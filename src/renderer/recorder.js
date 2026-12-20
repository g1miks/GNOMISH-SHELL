// Hidden page that records the screen (see recorder.js in the main process): it gets the primary
// screen and the system sound through getDisplayMedia, encodes them with MediaRecorder and hands
// the encoded data over once a second. MP4 (H.264) when this Chromium can write it, which every
// Windows player opens; WebM otherwise.
const api = window.shellApi;

const WITH_AUDIO = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
const VIDEO_ONLY = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

let recorder = null;
let stream = null;
let stopRequested = false;
let queue = Promise.resolve(); // chunks reach the main process strictly in order

// Chromium refuses most constraints in getDisplayMedia itself ("Invalid capture constraints"),
// so the stream is asked for plainly and the frame rate is set on the track afterwards.
async function capture(fps, audio) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: audio !== false });
  } catch {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }); // no audio device
  }
  try { await stream.getVideoTracks()[0].applyConstraints({ frameRate: { max: fps } }); } catch { /* keep the default */ }
  return stream;
}

api.on('rec:start', async ({ width, height, fps, audio }) => {
  stopRequested = false;
  try {
    stream = await capture(fps, audio);
  } catch (e) {
    api.recFailed(String(e && e.message || e));
    return;
  }
  if (stopRequested) { stream.getTracks().forEach((t) => t.stop()); return; }
  const hasAudio = stream.getAudioTracks().length > 0;
  const mimeType = (hasAudio ? WITH_AUDIO : VIDEO_ONLY).find((t) => MediaRecorder.isTypeSupported(t)) || '';
  // About 0.15 bit per pixel per frame: crisp text without huge files (1080p30 ≈ 9 Mbit/s).
  const bits = Math.round(Math.min(40e6, Math.max(4e6, width * height * fps * 0.15)));
  try {
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bits, audioBitsPerSecond: 160000 });
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    api.recFailed(String(e && e.message || e));
    return;
  }
  recorder.ondataavailable = (e) => {
    if (!e.data || !e.data.size) return;
    const blob = e.data;
    queue = queue.then(async () => api.recChunk(await blob.arrayBuffer()));
  };
  recorder.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    queue = queue.then(() => api.recEnd());
  };
  recorder.onerror = (e) => api.recFailed(String(e.error && e.error.message || 'recorder error'));
  // The screen going away (display unplugged, resolution change on some drivers) ends the recording.
  stream.getVideoTracks()[0].addEventListener('ended', () => { if (recorder && recorder.state !== 'inactive') recorder.stop(); });
  api.recBegin({ ext: recorder.mimeType.startsWith('video/mp4') ? 'mp4' : 'webm' });
  recorder.start(1000);
});

api.on('rec:stop', () => {
  stopRequested = true;
  if (recorder && recorder.state !== 'inactive') recorder.stop();
});
