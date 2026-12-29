// 16px symbolic icons in the Adwaita spirit, drawn for this project. All use currentColor.
(function () {
  const S = (body) => `<svg class="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const F = (body) => `<svg class="icon" viewBox="0 0 16 16" fill="currentColor">${body}</svg>`;

  window.ICONS = {
    wifi: F('<path d="M8 14.2 0.6 5.4a11.6 11.6 0 0 1 14.8 0z"/>'),
    // Strength 0-3: the fan filled from its foot, the rest faint.
    wifiBars(n) {
      const r = [4.6, 8.1, 11.6][n - 1];
      const fan = (q) => { const x = (q * 0.638).toFixed(2), y = (14.2 - q * 0.759).toFixed(2); return `M8 14.2 ${(8 - x).toFixed(2)} ${y}a${q} ${q} 0 0 1 ${(2 * x).toFixed(2)} 0z`; };
      return F(`<path opacity=".3" d="${fan(11.6)}"/>` + (r ? `<path d="${fan(r)}"/>` : ''));
    },
    // Ethernet port: a jack with its latch tab at the bottom and the contact pins inside.
    ethernet: `<svg class="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3.6 2.4h8.8a1.1 1.1 0 0 1 1.1 1.1v5.4a1.1 1.1 0 0 1-1.1 1.1H11v2.2H5v-2.2H3.6a1.1 1.1 0 0 1-1.1-1.1V3.5a1.1 1.1 0 0 1 1.1-1.1z"/><path d="M5.5 4.6v2.4M8 4.6v2.4M10.5 4.6v2.4" stroke-width="1.2"/></svg>`,
    wifiOff: F('<path opacity=".35" d="M8 14.2 0.6 5.4a11.6 11.6 0 0 1 14.8 0z"/>'),
    volume: F('<path d="M1.5 5.5h3L8.5 2v12l-4-3.5h-3z"/>') .replace('</svg>', '<path d="M10.8 5.2a3.8 3.8 0 0 1 0 5.6M12.6 3a7 7 0 0 1 0 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'),
    volumeMute: F('<path d="M1.5 5.5h3L8.5 2v12l-4-3.5h-3z"/>').replace('</svg>', '<path d="m11 5.8 4 4.4M15 5.8l-4 4.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'),
    speakers: S('<rect x="3.4" y="1.4" width="9.2" height="13.2" rx="1.8"/><circle cx="8" cy="9.8" r="2.5"/>').replace('</svg>', '<circle cx="8" cy="4.5" r="1.1" fill="currentColor" stroke="none"/></svg>'),
    headphones: S('<path d="M2.4 10.2V8a5.6 5.6 0 0 1 11.2 0v2.2"/>').replace('</svg>', '<rect x="1.6" y="9" width="3.4" height="5.2" rx="1.4" fill="currentColor"/><rect x="11" y="9" width="3.4" height="5.2" rx="1.4" fill="currentColor"/></svg>'),
    palette: S('<path d="M8 1.7a6.3 6.3 0 1 0 0 12.6c1.1 0 1.5-.8 1.2-1.6-.4-1.1.2-2 1.4-2h1.6c1.2 0 2.1-.9 2.1-2.4C14.3 4.5 11.5 1.7 8 1.7z"/>').replace('</svg>', '<g fill="currentColor" stroke="none"><circle cx="4.9" cy="8.2" r="1.05"/><circle cx="6.5" cy="5.1" r="1.05"/><circle cx="9.9" cy="5" r="1.05"/></g></svg>'),
    mic: S('<rect x="5.6" y="1.4" width="4.8" height="8" rx="2.4" fill="currentColor"/><path d="M3.2 7.6a4.8 4.8 0 0 0 9.6 0M8 12.4v2.2"/>'),
    // The bar's own: the capsule fills from below with the sound (.fill is moved by topbar.js).
    micLive: S('<clipPath id="mic-capsule"><rect x="4.8" y="0.6" width="6.4" height="9.6" rx="3.2"/></clipPath><g clip-path="url(#mic-capsule)" fill="currentColor" stroke="none"><rect x="4.8" y="0.6" width="6.4" height="9.6" opacity=".35"/><rect class="fill" x="4.8" y="0.6" width="6.4" height="9.6"/></g><path d="M3.2 7.6a4.8 4.8 0 0 0 9.6 0M8 12.4v2.2"/>'),
    micOff: S('<g opacity=".55"><rect x="5.6" y="1.4" width="4.8" height="8" rx="2.4" fill="currentColor"/><path d="M3.2 7.6a4.8 4.8 0 0 0 9.6 0M8 12.4v2.2"/></g><path d="m2.2 2.2 11.6 11.6"/>'),
    keyboard: S('<rect x="1.2" y="3.6" width="13.6" height="8.8" rx="1.8"/><path d="M4 6.4h0M6.7 6.4h0M9.3 6.4h0M12 6.4h0M5.2 9.6h5.6"/>'),
    mouse: S('<rect x="4" y="1.5" width="8" height="13" rx="4"/><path d="M8 4.4v2.4"/>'),
    bolt: F('<path d="M9.2 1.2 3.4 9h3.8l-.6 5.8L12.6 7H8.6z"/>'),
    display: S('<rect x="1.6" y="2.4" width="12.8" height="8.8" rx="1.6"/><path d="M5.4 14h5.2M8 11.4V14"/>'),
    play: F('<path d="M4.6 2.4c0-.6.6-.9 1.1-.6l8 5.4c.4.3.4.9 0 1.2l-8 5.4c-.5.3-1.1 0-1.1-.6z"/>'),
    pause: F('<rect x="3.4" y="2.4" width="3.3" height="11.2" rx="1"/><rect x="9.3" y="2.4" width="3.3" height="11.2" rx="1"/>'),
    // Media skip buttons; mirror images of each other. ("next" further down is the calendar's chevron.)
    skipNext: F('<path d="M2.4 3.4c0-.6.6-.9 1.1-.6l6.3 4.6c.4.3.4.9 0 1.2l-6.3 4.6c-.5.3-1.1 0-1.1-.6z"/><rect x="11" y="2.8" width="2.6" height="10.4" rx="1"/>'),
    skipPrev: F('<path d="M13.6 3.4c0-.6-.6-.9-1.1-.6L6.2 7.4c-.4.3-.4.9 0 1.2l6.3 4.6c.5.3 1.1 0 1.1-.6z"/><rect x="2.4" y="2.8" width="2.6" height="10.4" rx="1"/>'),
    music: S('<path d="M6 12.2V3.4l7-1.6v8.6"/><circle cx="4.2" cy="12.2" r="1.8"/><circle cx="11.2" cy="10.4" r="1.8"/>'),
    power: S('<path d="M8 1.8v5.4"/><path d="M4.6 3.6a5.6 5.6 0 1 0 6.8 0"/>'),
    lock: F('<rect x="3" y="7" width="10" height="7.5" rx="1.6"/>').replace('</svg>', '<path d="M5.2 7.2V5.1a2.8 2.8 0 0 1 5.6 0v2.1" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>'),
    settings: S('<circle cx="8" cy="8" r="2.1"/><path d="M8 1.2v1.9M8 12.9v1.9M1.2 8h1.9M12.9 8h1.9M3.2 3.2l1.35 1.35M11.45 11.45l1.35 1.35M3.2 12.8l1.35-1.35M11.45 4.55l1.35-1.35"/><circle cx="8" cy="8" r="4.6"/>'),
    grid: F('<rect x="1" y="1" width="3.6" height="3.6" rx="1"/><rect x="6.2" y="1" width="3.6" height="3.6" rx="1"/><rect x="11.4" y="1" width="3.6" height="3.6" rx="1"/><rect x="1" y="6.2" width="3.6" height="3.6" rx="1"/><rect x="6.2" y="6.2" width="3.6" height="3.6" rx="1"/><rect x="11.4" y="6.2" width="3.6" height="3.6" rx="1"/><rect x="1" y="11.4" width="3.6" height="3.6" rx="1"/><rect x="6.2" y="11.4" width="3.6" height="3.6" rx="1"/><rect x="11.4" y="11.4" width="3.6" height="3.6" rx="1"/>'),
    search: S('<circle cx="6.6" cy="6.6" r="4.6" stroke-width="1.8"/><path d="m10.2 10.2 4.3 4.3" stroke-width="1.9"/>'),
    close: S('<path d="m4.5 4.5 7 7M11.5 4.5l-7 7" stroke-width="1.9"/>'),
    moon: F('<path d="M10.8 1.6a6.6 6.6 0 1 0 3.7 10.9A6.4 6.4 0 0 1 10.8 1.6z"/>'),
    restart: S('<path d="M13.2 8.4A5.2 5.2 0 1 1 11.6 4"/>').replace('</svg>', '<path d="M14.2 1.8v4.6H9.6z" fill="currentColor"/></svg>'),
    logout: S('<path d="M6.5 2.2H3.2v11.6h3.3"/><path d="M7 8h7M11.2 5l3 3-3 3"/>'),
    exit: S('<rect x="2" y="2" width="12" height="12" rx="2.5"/><path d="m5.5 5.5 5 5M10.5 5.5l-5 5"/>'),
    taskbar: S('<rect x="1.6" y="2.6" width="12.8" height="10.8" rx="1.8"/>').replace('</svg>', '<rect x="1.6" y="10" width="12.8" height="3.4" rx="1" fill="currentColor"/></svg>'),
    darkStyle: S('<circle cx="8" cy="8" r="6"/>').replace('</svg>', '<path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor"/></svg>'),
    // The Windows logo (four panes), for notifications from Windows itself.
    windowsLogo: '<svg class="icon" viewBox="0 0 16 16"><path fill="#00a4ef" d="M1 1h6.6v6.6H1zM8.4 1H15v6.6H8.4zM1 8.4h6.6V15H1zM8.4 8.4H15V15H8.4z"/></svg>',
    taskmgr: S('<rect x="1.6" y="2.4" width="12.8" height="11.2" rx="2"/><path d="M3.8 9h2l1.3-3 2 5.4 1.2-2.4h2"/>'),
    pointer: F('<path d="M3.2 1.6 12.8 8.9l-4.1.5 2.4 4.7-1.9.9-2.4-4.7-3.6 2.9z"/>'),
    back: S('<path d="M10 3 5 8l5 5"/>'),
    trayUp: S('<path d="m3.5 10 4.5-4.5 4.5 4.5" stroke-width="1.9"/>'),
    next: S('<path d="m6 3 5 5-5 5"/>'),
    bell: S('<path d="M4 11.5V7a4 4 0 0 1 8 0v4.5l1.2 1.2H2.8z"/><path d="M6.6 14.2a1.5 1.5 0 0 0 2.8 0"/>'),
    star: S('<path d="m8 1.8 1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z"/>'),
    app: S('<rect x="2" y="2" width="12" height="12" rx="3"/><path d="M5.5 8h5M8 5.5v5"/>'),
    // Screen recording: a camera-shutter ring with the red-dot "record" inside (dot uses currentColor).
    record: S('<circle cx="8" cy="8" r="6.2"/>').replace('</svg>', '<circle cx="8" cy="8" r="3.1" fill="currentColor" stroke="none"/></svg>'),
    stop: F('<rect x="3.5" y="3.5" width="9" height="9" rx="2"/>'),
    eye: S('<path d="M1.2 8S3.7 3.5 8 3.5 14.8 8 14.8 8 12.3 12.5 8 12.5 1.2 8 1.2 8z" stroke-width="1.4"/><circle cx="8" cy="8" r="2" stroke-width="1.4"/>'),
    check: S('<path d="m3 8.4 3.2 3.2L13 4.8" stroke-width="1.9"/>'),
    folder: S('<path d="M1.8 4.2c0-.7.5-1.2 1.2-1.2h3.2l1.4 1.6H13c.7 0 1.2.5 1.2 1.2v6.2c0 .7-.5 1.2-1.2 1.2H3c-.7 0-1.2-.5-1.2-1.2z"/>'),
    updated: S('<path d="m3.4 8.6 3.1 3.1 6.1-7"/>'),
    alert: S('<path d="M8 1.8 14.6 13.6H1.4z"/><path d="M8 6.4v3.2"/>').replace('</svg>', '<circle cx="8" cy="11.6" r=".9" fill="currentColor" stroke="none"/></svg>'),
    battery(level, charging) {
      const h = Math.max(1, Math.round(9 * level));
      const bolt = charging ? '<path d="M8.9 5.5 6.6 9h2l-1.5 3.3" stroke="#000" stroke-width="1.2" fill="none"/>' : '';
      return `<svg class="icon" viewBox="0 0 16 16"><rect x="6" y="1" width="4" height="1.6" rx=".5" fill="currentColor"/><rect x="4.2" y="2.6" width="7.6" height="12.4" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="5.6" y="${13.6 - h}" width="4.8" height="${h}" rx=".8" fill="currentColor"/>${bolt}</svg>`;
    },
  };
})();
