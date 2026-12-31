// Hot corner: the push that Windows takes to another monitor.
//
// Windows 11 ("ease cursor movement between displays") carries the pointer over the screen edge even
// where no monitor touches it: next to a monitor that stands lower, a push towards the top-left corner
// that meets the left edge a little below the corner lands on that monitor, and the corner, a few
// pixels in size, is never touched. So the pointer's path is followed, and a push that was on its way
// to the corner ends in it, as at GNOME's pointer barrier.
const ALONG_BAR = 32;  // physical px below the corner: the edge of the bar itself, whatever the direction
const HEADING_UP = 140; // further down only a push that is going up

// Was a -> b (the last two places on the monitor; a may be null) a push to the corner of `mon`, before
// the pointer turned up at `now`? All in physical pixels.
function pushedToCorner(a, b, now, mon) {
  const on = (p) => p && p.x >= mon.left && p.x < mon.right && p.y >= mon.top && p.y < mon.bottom;
  if (!on(b) || now.x >= mon.left || !on(a)) return false;
  const dx = b.x - a.x, dy = b.y - a.y;
  if (dx > 0) return false;
  const left = b.x - mon.left;
  if (dx === 0 && left > 2) return false; // was standing still, then jumped: put there by a program
  if (left > -dx * 3 + 40) return false;  // too far from the edge to have got there at that pace
  const y = b.y - mon.top + (dx ? (dy / -dx) * left : 0); // where it met the edge
  return y < ALONG_BAR || (dy < 0 && y < HEADING_UP);
}

// Does another monitor touch the corner itself on the left? Then going there is an ordinary way to it.
function openOnLeft(bounds, all) {
  return all.some((d) => d.x < bounds.x && d.x + d.width >= bounds.x && d.y <= bounds.y && d.y + d.height > bounds.y);
}

// Follows the pointer (looked at every 30 ms, see lookout.js): a push into the corner of a monitor counts once, and again
// when the pointer has left it. The page of the bar is not always told that the pointer left (the overview closed under
// it), so it is followed here.
//   io: { at() -> { x, y } | null, put(x, y), held() -> a mouse button is down, now() }
//   look([{ id, left, top, right, bottom, away: a game or video is on it, open: see openOnLeft }]) -> id | null
const CORNER_PX = 3, PAUSE_MS = 600;
function makeCornerWatch(io) {
  let path = [];
  let armed = false;
  let firedAt = 0;
  let hold = null; // just put into the corner: a move Windows was still working on can carry it off again
  const fire = (mon) => {
    if (!armed) return null;
    armed = false;
    if (io.now() - firedAt < PAUSE_MS) return null;
    firedAt = io.now();
    return mon.id;
  };
  function look(mons) {
    const now = io.at();
    const [a, b] = path;
    path = now ? [b, now] : [];
    if (!now) return null;
    if (hold && io.now() > hold.until) hold = null;
    if (hold && now.x < hold.left) { io.put(hold.left, hold.top); path = []; return null; }
    if (a && b && now.x === b.x && now.y === b.y && now.x === a.x && now.y === a.y) return null; // at rest
    let inside = null;
    for (const mon of mons) {
      if (mon.away) continue;
      if (now.x >= mon.left && now.x < mon.left + CORNER_PX && now.y >= mon.top && now.y < mon.top + CORNER_PX) { inside = mon; break; }
      if (!a || !b || !pushedToCorner(a, b, now, mon) || mon.open || io.held()) continue;
      io.put(mon.left, mon.top);
      hold = { left: mon.left, top: mon.top, until: io.now() + 300 };
      path = [];
      armed = true;
      return fire(mon);
    }
    if (!inside) armed = true;
    else if (!io.held()) return fire(inside); // not with something dragged into it
    return null;
  }
  return { look, reset() { path = []; armed = false; } };
}

module.exports = { pushedToCorner, openOnLeft, makeCornerWatch };
