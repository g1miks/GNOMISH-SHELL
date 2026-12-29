// Alt+Tab, told from the raw keys (keyhook-worker.js): when the shell's own switcher (switcher.js) opens,
// moves and closes. Swallowed keys never reach Windows, so its own switcher does not come up.
const VK = { TAB: 0x09, ENTER: 0x0d, ESC: 0x1b, LEFT: 0x25, UP: 0x26, RIGHT: 0x27, DOWN: 0x28, DELETE: 0x2e, W: 0x57, F4: 0x73 };
const ALT = new Set([0x12, 0xa4, 0xa5]);
const MOVES = { [VK.LEFT]: 'prev', [VK.RIGHT]: 'next', [VK.UP]: 'up', [VK.DOWN]: 'down' };
const SHUTS = new Set([VK.DELETE, VK.W, VK.F4]); // the chosen window is closed
// While the panel is open the keys are for it: Alt+F4 or Alt+D must not reach the program underneath. Shift, Ctrl,
// Alt, Caps Lock, Win, Print Screen (a picture of the panel), the media keys and injected ones go their way.
const passes = (vk) => (vk >= 0x10 && vk <= 0x12) || vk === 0x14 || vk === 0x2c || vk === 0x5b || vk === 0x5c || (vk >= 0xa0 && vk <= 0xb7) || vk >= 0xe7;
const REPEAT_MS = 90; // Tab held down walks on, but not faster than one can see
const HELD_MS = 1100;  // Windows starts to repeat a held key after a second at most

// -> fn({ vk, down, up, alt, ctrl, win, shift, open, now }): null (none of its business) or
// { swallow, say: 'next' | 'prev' | 'up' | 'down' | 'shut' | 'commit' | 'cancel', open: what it is from now on,
//   mask: Alt must not look pressed alone (its release would open the app's menu, or change the language) }
function makeAltTab() {
  let held = false, saidAt = 0;
  let shutKey = 0, shutAt = 0; // one press closes one window, however long the key is held
  return ({ vk, down, up, alt, ctrl, win, shift, open, now }) => {
    if (vk === VK.TAB) {
      if (up) {
        const mine = held;
        held = false;
        return mine ? { swallow: true, open } : null;
      }
      if (!down) return null;
      if (!alt) return open ? { say: 'commit', open: false } : null; // the release of Alt went unseen
      if (!open && (ctrl || win)) return null; // Windows' own: Ctrl+Alt+Tab stays open by itself
      const repeated = held && now - saidAt < REPEAT_MS;
      held = true;
      if (repeated) return { swallow: true, open };
      saidAt = now;
      return { swallow: true, say: shift ? 'prev' : 'next', open: true, mask: !open || shift };
    }
    if (!open) return null;
    if (up && ALT.has(vk)) return { say: 'commit', open: false };
    if (up && vk === shutKey) shutKey = 0;
    if (!down || passes(vk)) return null;
    if (!alt) return { say: 'commit', open: false }; // the release of Alt went unseen: this key is not for the panel
    if (vk === VK.ESC) return { swallow: true, say: 'cancel', open: false };
    if (vk === VK.ENTER) return { swallow: true, say: 'commit', open: false };
    if (SHUTS.has(vk)) {
      const repeated = shutKey === vk && now - shutAt < HELD_MS;
      shutKey = vk;
      shutAt = now;
      return { swallow: true, say: repeated ? undefined : 'shut', open: true };
    }
    return { swallow: true, say: MOVES[vk], open: true };
  };
}

// The windows in the order they were last used: the one in front, then back in time. Minimized ones come
// last, as Windows has it. list is in Windows' own order (topmost first), which decides for those not seen yet.
function order(list, recent, current) {
  const rank = (w, z) => {
    if (w.hwnd === current) return -1;
    const r = recent.indexOf(w.hwnd);
    return (w.minimized ? 1e6 : 0) + (r < 0 ? recent.length + z : r);
  };
  return list.map((w, z) => [rank(w, z), w]).sort((a, b) => a[0] - b[0]).map((p) => p[1]);
}

module.exports = { makeAltTab, order, VK };
