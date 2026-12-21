// Moving previews on a page (the overview, Alt+Tab): all windows are parts of one captured picture
// (live-previews.js in the main process), so a <video> of the same stream lies in every frame, moved so that
// its window's part shows. The still picture stays under it, for windows that cannot be shown live.
(function () {
  const FPS = 30;
  // Protected windows (films, password managers) are drawn black by Windows.
  const probe = document.createElement('canvas');
  probe.width = probe.height = 12;
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  function isBlack(v, at, all) {
    const k = v.videoWidth / all.width;
    if (!k) return true;
    ctx.drawImage(v, at.x * k, at.y * k, at.w * k, at.h * k, 0, 0, 12, 12);
    return !ctx.getImageData(0, 0, 12, 12).data.some((c, i) => i % 4 !== 3 && c > 6);
  }

  // all: what live-previews.js gave; slot(hwnd) -> { frame, w, h } or null; current(): still wanted?
  // -> { freeze, resume, stop } or null
  window.showLive = async function showLive(all, slot, current) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: {
      chromeMediaSource: 'desktop', chromeMediaSourceId: all.source, maxFrameRate: FPS, maxWidth: all.width, maxHeight: all.height } } });
    const shown = [];
    const live = {
      freeze() { for (const { v } of shown) v.pause(); },
      resume() { for (const { v } of shown) v.play().catch(() => {}); },
      stop() {
        stream.getTracks().forEach((t) => t.stop());
        for (const { v } of shown) { v.srcObject = null; v.remove(); }
      },
    };
    if (!current()) { live.stop(); return null; }
    for (const [hwnd, at] of Object.entries(all.at)) {
      const p = slot(hwnd);
      // A window of extreme shape has a preview of another: that one stays a still picture.
      if (!p || Math.abs((p.w / p.h) / (at.w / at.h) - 1) > 0.03) continue;
      const v = document.createElement('video');
      v.className = 'live';
      v.muted = true;
      v.style.width = all.width / at.w * 100 + '%';
      v.style.height = all.height / at.h * 100 + '%';
      v.style.left = -at.x / at.w * 100 + '%';
      v.style.top = -at.y / at.h * 100 + '%';
      v.srcObject = stream;
      p.frame.appendChild(v);
      shown.push({ v, at });
      v.play().catch(() => {});
    }
    if (!shown.length) { live.stop(); return null; }
    // Windows needs a moment to draw them all; until then the still pictures are seen.
    await new Promise((r) => { shown[0].v.requestVideoFrameCallback(r); setTimeout(r, 1000); });
    await new Promise((r) => setTimeout(r, 120));
    if (!current()) { live.stop(); return null; }
    for (const { v, at } of shown) if (!isBlack(v, at, all)) v.classList.add('on'); else v.remove();
    return live;
  };
})();
