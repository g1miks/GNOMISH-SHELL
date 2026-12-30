// Flags for the keyboard layout on the top bar: Windows' emoji font has none. Drawn for this project on a
// 22x15 grid, so that at the bar's size stripes and crosses fall on whole pixels; small emblems are hinted at.
(function () {
  const W = 22, H = 15;
  const R = (x, y, w, h, c) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}"/>`;
  const C = (x, y, r, c) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
  const P = (d, c) => `<path d="${d}" fill="${c}"/>`;
  const all = (c) => R(0, 0, W, H, c);
  // Stripes from the top / from the left: 'colour' or ['colour', share]
  const stripes = (parts, down) => {
    const list = parts.map((p) => (Array.isArray(p) ? p : [p, 1]));
    const sum = list.reduce((s, p) => s + p[1], 0), size = down ? H : W;
    let at = 0;
    return list.map(([c, n]) => {
      const from = Math.round(at / sum * size);
      at += n;
      const to = Math.round(at / sum * size);
      return down ? R(0, from, W, to - from, c) : R(from, 0, to - from, H, c);
    }).join('');
  };
  const h = (...p) => stripes(p, true), v = (...p) => stripes(p, false);
  const star = (x, y, r, c) => P('M' + Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * 0.4 : r;
    return (x + q * Math.cos(a)).toFixed(2) + ' ' + (y + q * Math.sin(a)).toFixed(2);
  }).join('L') + 'z', c);
  const crescent = (x, y, r, c, back, shift = 0.35) => C(x, y, r, c) + C(x + r * shift, y, r * 0.8, back);
  const nordic = (back, cross, inner) => all(back) + R(6, 0, 5, H, cross) + R(0, 5, W, 5, cross) + (inner ? R(7.5, 0, 2, H, inner) + R(0, 6.5, W, 2, inner) : '');

  const FLAGS = {
    RU: h('#fff', '#0039a6', '#d52b1e'),
    US: [0, 1, 2, 3, 4, 5, 6].map((i) => R(0, i ? i * 2 + 1 : 0, W, i ? 2 : 3, i % 2 ? '#fff' : '#bf2136')).join('') + R(0, 0, 10, 9, '#2b3a72')
      + [1.5, 4.5, 7.5].map((y) => [1.5, 4, 6.5, 9].map((x) => C(x - 0.2, y, 0.6, '#fff')).join('')).join(''),
    GB: all('#012169') + `<path d="M0 0 22 15M22 0 0 15" stroke="#fff" stroke-width="3"/><path d="M0 0 22 15M22 0 0 15" stroke="#c8102e" stroke-width="1.1"/>` + R(8, 0, 6, H, '#fff') + R(0, 5, W, 5, '#fff') + R(9.5, 0, 3, H, '#c8102e') + R(0, 6, W, 3, '#c8102e'),
    UA: h('#0057b7', '#ffd700'),
    BY: h(['#ce1720', 2], ['#007c30', 1]) + R(0, 0, 3, H, '#fff') + [1, 4, 7, 10, 13].map((y) => P(`M1.5 ${y - 1}l1.2 1.5-1.2 1.5L.3 ${y + 0.5}z`, '#ce1720')).join(''),
    KZ: all('#00abc2') + C(12, 6, 3, '#fec50c') + P('M5.5 8.2c2 .2 3.6 1.2 6.5 3.3 2.9-2.1 4.5-3.1 6.5-3.3-1 2.3-3.5 3.6-6.5 4.2-3-.6-5.5-1.9-6.5-4.2z', '#fec50c') + [1, 4, 7, 10, 13].map((y) => R(1.5, y, 1, 1.5, '#fec50c')).join(''),
    KG: all('#e8112d') + C(11, 7.5, 4.2, '#ffef00') + C(11, 7.5, 2.2, '#e8112d') + C(11, 7.5, 1.5, '#ffef00'),
    UZ: h(['#0099b5', 5], ['#fff', 5], ['#1eb53a', 5]) + R(0, 5, W, 0.7, '#ce1126') + R(0, 9.3, W, 0.7, '#ce1126') + crescent(4, 2.5, 1.7, '#fff', '#0099b5'),
    TJ: h(['#cc0000', 2], ['#fff', 3], ['#006600', 2]) + P('M9.5 9l-.6-2.2 1.3.9.8-1.7.8 1.7 1.3-.9-.6 2.2z', '#f8c300'),
    TM: all('#00843d') + R(3, 0, 4, H, '#c8313e') + crescent(11, 4, 2, '#fff', '#00843d'),
    AZ: h('#0092bc', '#e4002b', '#00af66') + crescent(10.5, 7.5, 1.9, '#fff', '#e4002b') + star(13, 7.5, 1.1, '#fff'),
    AM: h('#d90012', '#0033a0', '#f2a800'),
    GE: all('#fff') + R(9.5, 0, 3, H, '#f00') + R(0, 6, W, 3, '#f00') + [[4.7, 3], [17.3, 3], [4.7, 12], [17.3, 12]].map(([x, y]) => R(x - 1.2, y - 0.4, 2.4, 0.8, '#f00') + R(x - 0.4, y - 1.2, 0.8, 2.4, '#f00')).join(''),
    MD: v('#0046ae', '#ffd200', '#cc092f') + P('M9.5 5h3v3l-1.5 2.5L9.5 8z', '#7a4a1c'),
    DE: h('#1a1a1a', '#dd0000', '#ffce00'),
    AT: h('#ed2939', '#fff', '#ed2939'),
    CH: all('#d52b1e') + R(9.5, 3, 3, 9, '#fff') + R(6.5, 6, 9, 3, '#fff'),
    FR: v('#0055a4', '#fff', '#ef4135'),
    IT: v('#009246', '#fff', '#ce2b37'),
    BE: v('#1a1a1a', '#fae042', '#ed2939'),
    IE: v('#169b62', '#fff', '#ff883e'),
    RO: v('#002b7f', '#fcd116', '#ce1126'),
    NL: h('#ae1c28', '#fff', '#21468b'),
    LU: h('#ed2939', '#fff', '#00a1de'),
    HU: h('#cd2a3e', '#fff', '#436f4d'),
    BG: h('#fff', '#00966e', '#d62612'),
    EE: h('#0072ce', '#1a1a1a', '#fff'),
    LT: h('#fdb913', '#006a44', '#c1272d'),
    LV: h(['#9e3039', 2], ['#fff', 1], ['#9e3039', 2]),
    PL: h('#fff', '#dc143c'),
    CZ: h('#fff', '#d7141a') + P('M0 0 10 7.5 0 15z', '#11457e'),
    SK: h('#fff', '#0b4ea2', '#ee1c25') + P('M3 3.5h6V8c0 2-1.5 3-3 3.8C4.5 11 3 10 3 8z', '#fff') + P('M3.7 4.2h4.6V8c0 1.5-1.1 2.4-2.3 3-1.2-.6-2.3-1.5-2.3-3z', '#ee1c25') + R(5.5, 5, 1, 4.5, '#fff') + R(4.5, 6.2, 3, 1, '#fff'),
    SI: h('#fff', '#005da4', '#ed1c24') + P('M4 2.5h4V6c0 1.4-1 2-2 2.5C5 8 4 7.4 4 6z', '#003f87') + P('M4.5 6.5 6 4.3l1.5 2.2z', '#fff'),
    HR: h('#ff0000', '#fff', '#171796') + [0, 1, 2, 3].map((y) => [0, 1, 2, 3].map((x) => R(8.2 + x * 1.4, 4.5 + y * 1.5, 1.4, 1.5, (x + y) % 2 ? '#fff' : '#d00')).join('')).join(''),
    RS: h('#c6363c', '#0c4076', '#fff') + P('M5.5 3.5h4.5v4.5c0 1.8-1.2 2.7-2.25 3.2-1.05-.5-2.25-1.4-2.25-3.2z', '#fff') + P('M6.2 4.2h3.1V8c0 1.3-.8 2-1.55 2.4C7 10 6.2 9.3 6.2 8z', '#c6363c'),
    ES: h(['#aa151b', 1], ['#f1bf00', 2], ['#aa151b', 1]) + R(5, 5.5, 3, 4, '#ad4a2b'),
    PT: v(['#046a38', 2], ['#da291c', 3]) + C(9, 7.5, 3, '#ffe900') + R(7.7, 6, 2.6, 3, '#fff') + R(8.3, 6.6, 1.4, 1.7, '#003da5'),
    BR: all('#009c3b') + P('M11 1.5 20 7.5 11 13.5 2 7.5z', '#ffdf00') + C(11, 7.5, 3.2, '#002776') + P('M8 6.7c2.2-.4 4.4.2 6.1 1.7l-.3.8C12 7.7 10 7.2 7.9 7.6z', '#fff'),
    MX: v('#006847', '#fff', '#ce1126') + C(11, 7.5, 1.9, '#8a5a2b'),
    AR: h('#74acdf', '#fff', '#74acdf') + C(11, 7.5, 1.7, '#f6b40e'),
    CA: v(['#d52b1e', 1], ['#fff', 2], ['#d52b1e', 1]) + P('M11 2.7l1 1.9 1-.5-.4 2.7 1.2-1.2.3.9 1.5-.2-.6 1.6.6.5-2.6 2 .2 1.1-1.8-.3V13h-.8v-1.8l-1.8.3.2-1.1-2.6-2 .6-.5-.6-1.6 1.5.2.3-.9 1.2 1.2-.4-2.7 1 .5z', '#d52b1e'),
    SE: nordic('#006aa7', '#fecc02').replace(/width="5"/, 'width="3"').replace(/x="6"/, 'x="7"').replace(/y="5"/, 'y="6"').replace(/height="5"/, 'height="3"'),
    FI: nordic('#fff', '#003580'),
    DK: all('#c8102e') + R(7, 0, 3, H, '#fff') + R(0, 6, W, 3, '#fff'),
    NO: nordic('#ba0c2f', '#fff', '#00205b'),
    IS: nordic('#02529c', '#fff', '#dc1e35'),
    GR: [0, 1, 2, 3, 4].map((i) => R(0, i * 3, W, 3, i % 2 ? '#fff' : '#0d5eaf')).join('') + R(0, 0, 9, 9, '#0d5eaf') + R(3.5, 0, 2, 9, '#fff') + R(0, 3.5, 9, 2, '#fff'),
    TR: all('#e30a17') + crescent(8, 7.5, 3.9, '#fff', '#e30a17', 0.3) + star(13.2, 7.5, 1.9, '#fff'),
    IL: all('#fff') + R(0, 1.5, W, 2, '#0038b8') + R(0, 11.5, W, 2, '#0038b8') + '<path d="M11 4.7l2.5 4.2h-5zM11 10.3l2.5-4.2h-5z" fill="none" stroke="#0038b8" stroke-width=".8"/>',
    IN: h('#ff9933', '#fff', '#138808') + '<circle cx="11" cy="7.5" r="1.7" fill="none" stroke="#000080" stroke-width=".7"/>' + C(11, 7.5, 0.5, '#000080'),
    JP: all('#fff') + C(11, 7.5, 4.3, '#bc002d'),
    CN: all('#de2910') + star(4.5, 4.8, 2.9, '#ffde00') + [[9, 2], [10.7, 3.8], [10.7, 6.2], [9, 8]].map(([x, y]) => C(x, y, 0.7, '#ffde00')).join(''),
    TW: all('#fe0000') + R(0, 0, 11, 8, '#000095') + C(5.5, 4, 2.4, '#fff'),
    KR: all('#fff') + P('M7.6 6.2a3.7 3.7 0 0 1 6.8 2.6 1.85 1.85 0 0 1-3.4-1.3 1.85 1.85 0 0 0-3.4-1.3z', '#cd2e3a') + P('M14.4 8.8a3.7 3.7 0 0 1-6.8-2.6 1.85 1.85 0 0 1 3.4 1.3 1.85 1.85 0 0 0 3.4 1.3z', '#0047a0')
      + [[3.5, 3.2, -56], [18.5, 11.8, -56], [18.5, 3.2, 56], [3.5, 11.8, 56]].map(([x, y, a]) => `<g transform="translate(${x} ${y}) rotate(${a})">${[-1.2, 0, 1.2].map((q) => R(-1.5, q - 0.3, 3, 0.7, '#222')).join('')}</g>`).join(''),
    VN: all('#da251d') + star(11, 7.8, 4.6, '#ffff00'),
    TH: h(['#a51931', 1], ['#f4f5f8', 1], ['#2d2a4a', 2], ['#f4f5f8', 1], ['#a51931', 1]),
    ID: h('#ce1126', '#fff'),
    MN: v('#c4272f', '#015197', '#c4272f') + R(2.5, 6, 1, 6, '#f9cf02') + R(4.5, 6, 1, 6, '#f9cf02') + C(4, 4, 1, '#f9cf02'),
  };

  // 'sr-Latn-RS' -> 'RS'; a bare 'ru' -> the country it is most spoken in
  function region(locale) {
    try { const l = new Intl.Locale(locale); return l.region || l.maximize().region || ''; } catch { return ''; }
  }
  // The flag of a layout's locale; two letters of the language where there is none.
  function flag(locale) {
    const body = FLAGS[region(locale)];
    if (body) return `<svg class="flag" viewBox="0 0 ${W} ${H}">${body}</svg>`;
    return `<span class="flag letters">${code(locale)}</span>`;
  }
  // 'ru-RU' -> 'RU', 'en-US' -> 'EN'
  const code = (locale) => String(locale).slice(0, 2).toUpperCase().replace(/[^A-Z]/g, '') || '?';
  // As the user has it (prefs.js, layoutLook): the flag or plain letters.
  const mark = (locale, look) => (look === 'letters' ? `<span class="flag letters plain">${code(locale)}</span>` : flag(locale));
  const api = { FLAGS, region, flag, mark };
  if (typeof module === 'object') module.exports = api; else window.FLAG = api;
})();
