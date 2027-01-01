// Moving previews on a page (the overview, Alt+Tab): all windows are parts of one captured picture
// (live-previews.js in the main process). One <video>, on no page, plays it, and each frame is drawn in parts onto a
// canvas in every preview. (A <video> in each preview was simpler, but two of them on a page let Chromium draw the
// whole page only at every second picture of the screen: 100 a second instead of 200.) The still picture stays under
// it, for windows that cannot be shown live.
(function () {
  const FPS = 30;
  // Protected windows (films, password managers) are drawn black by Windows.
  const probe = document.createElement('canvas');
  probe.width = probe.height = 12;
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  function isBlack(canvas) {
    ctx.drawImage(canvas, 0, 0, 12, 12);
    return !ctx.getImageData(0, 0, 12, 12).data.some((c, i) => i % 4 !== 3 && c > 6);
  }

  // all: what live-previews.js gave; slot(hwnd) -> { frame, w, h } or null; current(): still wanted?
  // -> { freeze, resume, end (the last picture stays), stop } or null
  window.showLive = async function showLive(all, slot, current) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: {
      chromeMediaSource: 'desktop', chromeMediaSourceId: all.source, maxFrameRate: FPS, maxWidth: all.width, maxHeight: all.height } } });
    const video = document.createElement('video');
    let shown = [];
    const live = {
      ended: false,
      freeze() { video.pause(); },
      resume() { if (!live.ended) video.play().catch(() => {}); },
      end() {
        live.ended = true;
        stream.getTracks().forEach((t) => t.stop());
        video.srcObject = null;
      },
      stop() {
        live.end();
        for (const { canvas } of shown) canvas.remove();
      },
    };
    if (!current()) { live.stop(); return null; }
    for (const [hwnd, at] of Object.entries(all.at)) {
      const p = slot(hwnd);
      // A window of extreme shape has a preview of another: that one stays a still picture.
      if (!p || Math.abs((p.w / p.h) / (at.w / at.h) - 1) > 0.03) continue;
      const canvas = document.createElement('canvas');
      canvas.className = 'live';
      canvas.width = at.w;
      canvas.height = at.h;
      p.frame.appendChild(canvas);
      shown.push({ canvas, at, to: canvas.getContext('2d', { alpha: false }) });
    }
    if (!shown.length) { live.stop(); return null; }
    const draw = () => {
      if (live.ended) return;
      const k = video.videoWidth / all.width;
      for (const { at, to } of shown) to.drawImage(video, at.x * k, at.y * k, at.w * k, at.h * k, 0, 0, at.w, at.h);
      video.requestVideoFrameCallback(draw);
    };
    video.muted = true;
    video.srcObject = stream;
    video.requestVideoFrameCallback(draw);
    video.play().catch(() => {});
    // Windows needs a moment to draw them all; until then the still pictures are seen.
    await new Promise((r) => { video.requestVideoFrameCallback(r); setTimeout(r, 1000); });
    await new Promise((r) => setTimeout(r, 120));
    if (!current()) { live.stop(); return null; }
    shown = shown.filter(({ canvas }) => {
      const black = isBlack(canvas);
      if (black) canvas.remove(); else canvas.classList.add('on');
      return !black;
    });
    return live;
  };
})();
