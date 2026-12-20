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

module.exports = { pushedToCorner, openOnLeft };
