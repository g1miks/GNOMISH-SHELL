// From the peak Windows measures at the microphone to how full its icon in the bar is.
// Loudness is heard in decibels: on a plain 0..1 scale ordinary speech would hardly lift the fill.
const QUIET_DB = -46; // the noise of a room: empty
const LOUD_DB = -8;   // speaking up: full
const FALL = 0.0027;  // the most it sinks in a millisecond, so it drops softly between syllables

function levelOf(peak) {
  if (!(peak > 0)) return 0;
  return Math.max(0, Math.min(1, (20 * Math.log10(peak) - QUIET_DB) / (LOUD_DB - QUIET_DB)));
}
// Up at once, down slowly. ms: since the last look.
const fall = (shown, now, ms) => Math.max(now, shown - FALL * ms, 0);

module.exports = { levelOf, fall };
