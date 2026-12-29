// Which of the programs that can play something the player in the calendar shows.
//   sessions: [{ app, status }] in Windows' order; current: the index of the one Windows calls current, or -1
//   stick: the program whose button was just pressed here. It stays, or pausing it would swap it for another.
// -> an index, or -1
const SHOWN = ['playing', 'paused', 'changing'];
function pick(sessions, current, stick) {
  const ok = (i) => i >= 0 && !!sessions[i] && SHOWN.includes(sessions[i].status);
  const stuck = stick ? sessions.findIndex((s, i) => s.app === stick && ok(i)) : -1;
  if (stuck >= 0) return stuck;
  // Windows' choice may be something paused long ago while another program plays.
  if (ok(current) && sessions[current].status === 'playing') return current;
  const playing = sessions.findIndex((s) => s.status === 'playing');
  if (playing >= 0) return playing;
  return ok(current) ? current : sessions.findIndex((_s, i) => ok(i));
}
module.exports = { pick };
