// The farewell of a removed program: its icon crumbles to dust that the wind carries off. One small canvas around
// the icon, there for about a second. Where a grain is at a given moment is worked out from the moment alone, so a
// late frame costs a step and never the pace; the part not yet reached is drawn in one piece per row.
(() => {
  const SWEEP = 520;            // ms for the wind to pass over the icon
  const LIFE = 460, MORE = 420; // of a grain, and up to how much longer
  const GRAINS = 36;            // across the icon
  const SPARKS = 90;

  // What the icon shows, w x h device pixels: its picture, or the lettered tile of one that has none.
  function pictureOf(el, w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    if (el.tagName === 'IMG') {
      const k = Math.min(w / el.naturalWidth, h / el.naturalHeight), iw = el.naturalWidth * k, ih = el.naturalHeight * k; // object-fit: contain
      g.imageSmoothingQuality = 'high';
      g.drawImage(el, (w - iw) / 2, (h - ih) / 2, iw, ih);
    } else {
      g.fillStyle = '#4e4e56';
      g.beginPath(); g.roundRect(0, 0, w, h, w * 0.24); g.fill();
      g.fillStyle = 'rgba(255, 255, 255, 0.85)';
      g.font = `700 ${Math.round(h * 0.44)}px ${getComputedStyle(el).fontFamily}`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(el.textContent, w / 2, h / 2);
    }
    return c;
  }

  // icon: the picture's element; going(): false ends it at once. -> when its place may be taken by the others
  window.crumble = async (icon, going = () => true) => {
    if (icon.tagName === 'IMG' && !icon.naturalWidth) return;
    // It gathers itself first, from the size it has (smaller while its uninstaller worked).
    const size = parseFloat(getComputedStyle(icon).scale) || 1;
    await icon.animate({ scale: [size, size * 0.86, 1.04], rotate: ['0deg', '-3deg', '2deg'] }, { duration: 240, easing: 'ease-in-out' }).finished.catch(() => {});
    if (!going() || !icon.isConnected) return;
    const dpr = window.devicePixelRatio || 1, r = icon.getBoundingClientRect();
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (!w || !h) return;
    const left = Math.round(w * 0.35), top = Math.round(h * 1.15); // room for the dust: up and to the right
    const cv = document.createElement('canvas');
    cv.className = 'crumble';
    cv.width = left + Math.round(w * 2.75); cv.height = top + Math.round(h * 1.4);
    Object.assign(cv.style, { left: r.left - left / dpr + 'px', top: r.top - top / dpr + 'px', width: cv.width / dpr + 'px', height: cv.height / dpr + 'px' });
    const g = cv.getContext('2d'), pic = pictureOf(icon, w, h);

    const side = Math.max(2, Math.ceil(w / GRAINS)), cols = Math.ceil(w / side), rows = Math.ceil(h / side);
    const tiny = document.createElement('canvas');
    tiny.width = cols; tiny.height = rows;
    const tg = tiny.getContext('2d', { willReadFrequently: true });
    tg.drawImage(pic, 0, 0, cols, rows);
    const seen = tg.getImageData(0, 0, cols, rows).data;
    const rnd = Math.random;
    const starts = (u, v) => (u * 0.72 + (1 - v) * 0.12 + rnd() * 0.16) * SWEEP; // from the left, the top a little earlier
    const grain = (x, y, at) => ({ x, y, at, life: LIFE + rnd() * MORE, dx: w * (0.6 + rnd() * 1), dy: -h * (0.15 + rnd() * 0.9), turn: 3 + rnd() * 5, phase: rnd() * 6.3, sway: side * (1 + rnd() * 3) });
    const grid = [], whole = []; // whole[row][col]: until when everything from this column on is untouched
    for (let j = 0; j < rows; j++) {
      const row = [], until = new Array(cols + 1).fill(Infinity);
      for (let i = 0; i < cols; i++) row.push(seen[(j * cols + i) * 4 + 3] > 10 ? grain(i * side, j * side, starts(i / cols, j / rows)) : null);
      for (let i = cols - 1; i >= 0; i--) until[i] = Math.min(until[i + 1], row[i] ? row[i].at : Infinity);
      grid.push(row); whole.push(until);
    }
    const sparks = Array.from({ length: SPARKS }, () => { const u = rnd(), v = rnd(); return Object.assign(grain(u * w, v * h, starts(u, v)), { size: (1.2 + rnd() * 1.8) * dpr }); })
      .filter((s) => seen[(Math.floor(s.y / h * rows) * cols + Math.floor(s.x / w * cols)) * 4 + 3] > 10);
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3584e4';

    // Where it is by now: slow at first, then the wind has it.
    const px = (p, k) => left + p.x + p.dx * Math.pow(k, 1.8) + Math.sin(p.phase + k * p.turn) * p.sway * k;
    const py = (p, k) => top + p.y + p.dy * Math.pow(k, 1.5) + Math.cos(p.phase + k * p.turn) * p.sway * k;
    function draw(t) {
      g.clearRect(0, 0, cv.width, cv.height);
      g.globalAlpha = 1;
      for (let j = 0; j < rows; j++) {
        const row = grid[j], until = whole[j];
        let from = 0;
        while (from < cols && until[from] <= t) from++;
        const y = j * side, sh = Math.min(side, h - y);
        if (from < cols) g.drawImage(pic, from * side, y, w - from * side, sh, left + from * side, top + y, w - from * side, sh);
        for (let i = 0; i < from; i++) {
          const p = row[i];
          if (!p) continue;
          const k = Math.max(0, (t - p.at) / p.life);
          if (k >= 1) { row[i] = null; continue; }
          const s = side * (1 - 0.7 * k);
          g.globalAlpha = 1 - k * k;
          g.drawImage(pic, p.x, p.y, side, sh, px(p, k), py(p, k), s, s);
        }
      }
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = `color-mix(in srgb, ${accent} 70%, white)`;
      for (const p of sparks) {
        const k = (t - p.at) / p.life;
        if (k <= 0 || k >= 1) continue;
        g.globalAlpha = Math.sin(Math.PI * k);
        g.fillRect(px(p, k * 1.1), py(p, k * 1.1), p.size, p.size);
      }
      g.globalCompositeOperation = 'source-over';
    }

    draw(0);
    document.body.appendChild(cv);
    icon.style.visibility = 'hidden';
    const end = SWEEP + LIFE + MORE, free = SWEEP * 0.95;
    return new Promise((done) => {
      let t0 = 0;
      const step = (now) => {
        t0 ||= now;
        const t = now - t0;
        if (t >= free || !going()) done();
        if (t >= end || !going()) { cv.remove(); cv.width = 0; return; }
        draw(t);
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  };
})();
