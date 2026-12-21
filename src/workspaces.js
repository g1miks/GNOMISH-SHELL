// GNOME's rules for workspaces, apart from Windows (desktops-worker.js): there is always exactly one empty
// workspace, at the end; one that was emptied goes away as soon as it is left.
// ids: the desktops in order; current: the one on screen; used: Set of those with windows.
// -> { remove: [ids], add: whether an empty one has to be made at the end }
function tidy(ids, current, used) {
  const remove = [];
  let left = ids.filter((id, i) => {
    const goes = !used.has(id) && id !== current && i < ids.length - 1;
    if (goes) remove.push(id);
    return !goes;
  });
  // The one on screen is empty and comes last but one: it is the spare one now.
  const [a, b] = left.slice(-2);
  if (b && !used.has(b) && b !== current && !used.has(a)) { remove.push(b); left = left.slice(0, -1); }
  return { remove, add: used.has(left[left.length - 1]) };
}

module.exports = { tidy };
