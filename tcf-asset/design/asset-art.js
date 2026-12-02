// The <Department> ASSET artwork: one picture for every department, with the
// department's name on its nameplate (decision 7, 2026-09-19).
//
// Drawn as SVG rather than painted, for two reasons. The words on it must be
// right and change per department — an image generator misspells text and
// would need a new picture per department. And a vector is sharp at any size:
// the same drawing is the 48 px tile, the department page's card and the
// 3840 px master (render-art.mjs).
//
// It keeps the portal artwork's language (app/build/portal-art-prompts.md): a
// low dark navy plinth with a glowing electric-blue rim and a gold ring, a front
// three-quarter object in sapphire blue and polished gold, transparent ground.
//
// Works in a browser (window.assetArt) and in Node (module.exports).
;(function (root) {
  const TILT = 0.23 // how far a box edge climbs per unit across: the plinth's own perspective

  // A box standing with its front-bottom corner at (x, y): a to the left, b to the right, h tall.
  function box(x, y, a, b, h) {
    const L = [x - a, y - a * TILT]
    const R = [x + b, y - b * TILT]
    const up = (p) => [p[0], p[1] - h]
    const back = [L[0] + b, L[1] - b * TILT]
    return { B: [x, y], L, R, Bt: up([x, y]), Lt: up(L), Rt: up(R), back: up(back), a, b, h }
  }
  const pts = (...points) => points.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ')

  // The unit square mapped onto a face, so labels drawn in 0..1 lie on it in perspective.
  const onLeft = (k) => `matrix(${k.a},${(k.a * TILT).toFixed(2)},0,${k.h},${k.Lt[0].toFixed(1)},${k.Lt[1].toFixed(1)})`
  const onRight = (k) => `matrix(${k.b},${(-k.b * TILT).toFixed(2)},0,${k.h},${k.Bt[0].toFixed(1)},${k.Bt[1].toFixed(1)})`
  const onTop = (k) => `matrix(${k.b},${(-k.b * TILT).toFixed(2)},${-k.a},${(-k.a * TILT).toFixed(2)},${k.Bt[0].toFixed(1)},${k.Bt[1].toFixed(1)})`

  function drawBox(k, id, { label, badge } = {}) {
    return `
    <g>
      <polygon points="${pts(k.B, k.L, k.Lt, k.Bt)}" fill="url(#${id}-left)"/>
      <polygon points="${pts(k.B, k.R, k.Rt, k.Bt)}" fill="url(#${id}-right)"/>
      <polygon points="${pts(k.Bt, k.Lt, k.back, k.Rt)}" fill="url(#${id}-top)"/>
      <!-- tape: across the lid, down the left face -->
      <g transform="${onTop(k)}"><rect x="0.42" y="0" width="0.16" height="1" fill="url(#aa-gold-flat)" opacity="0.95"/></g>
      <g transform="${onLeft(k)}"><rect x="0.43" y="0" width="0.14" height="0.36" fill="url(#aa-gold-flat)" opacity="0.9"/></g>
      ${label ? `<g transform="${onLeft(k)}">
        <rect x="0.12" y="0.46" width="0.5" height="0.36" rx="0.03" fill="url(#aa-gold)" stroke="#fff3c4" stroke-width="0.006"/>
        ${[0.16, 0.19, 0.215, 0.25, 0.29, 0.31, 0.345, 0.38, 0.4, 0.44, 0.47, 0.5, 0.53, 0.56]
          .map((x, i) => `<rect x="${x}" y="0.52" width="${i % 3 === 0 ? 0.018 : 0.01}" height="0.2" fill="#0a1d3d"/>`).join('')}
      </g>` : ''}
      ${badge ? `<g transform="${onRight(k)}">
        <circle cx="0.5" cy="0.52" r="0.22" fill="url(#aa-gold)" stroke="#fff3c4" stroke-width="0.012"/>
        <path d="M0.39 0.53 L0.47 0.62 L0.63 0.42" fill="none" stroke="#0a1d3d" stroke-width="0.06" stroke-linecap="round" stroke-linejoin="round"/>
      </g>` : ''}
      <!-- gold trim on the edges that face the light -->
      <polyline points="${pts(k.Lt, k.Bt, k.Rt)}" fill="none" stroke="url(#aa-gold-edge)" stroke-width="5" stroke-linejoin="round"/>
      <polyline points="${pts(k.Lt, k.back, k.Rt)}" fill="none" stroke="#ffe7a8" stroke-width="2.4" stroke-linejoin="round" opacity="0.8"/>
      <line x1="${k.B[0]}" y1="${k.B[1]}" x2="${k.Bt[0]}" y2="${k.Bt[1]}" stroke="url(#aa-silver-edge)" stroke-width="5"/>
      <polyline points="${pts(k.L, k.B, k.R)}" fill="none" stroke="#0b1f3f" stroke-width="3" stroke-linejoin="round"/>
    </g>`
  }

  function boxGradients(id, dark, mid, light) {
    return `
    <linearGradient id="${id}-left" x1="0" y1="0" x2="1" y2="0.3"><stop offset="0" stop-color="${dark}"/><stop offset="1" stop-color="${mid}"/></linearGradient>
    <linearGradient id="${id}-right" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${mid}"/><stop offset="0.55" stop-color="${light}"/><stop offset="1" stop-color="${mid}"/></linearGradient>
    <linearGradient id="${id}-top" x1="0" y1="1" x2="0.8" y2="0"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="#cfe2ff"/></linearGradient>`
  }

  // The plate's inner width is 560 units. IBM Plex Sans 600 capitals with the
  // tracking below run about 0.7 em each; beyond that, compress to fit.
  // Lengths are of what is drawn: an escaped "&amp;" is one character on the plate.
  const drawn = (text) => text.replace(/&(amp|lt|gt|quot|#39);/g, '_').length

  function line(text, x, y, size) {
    const fit = drawn(text) * size * 0.7 > 560 ? ' textLength="560" lengthAdjust="spacingAndGlyphs"' : ''
    const common = `x="${x}" text-anchor="middle" font-family="'IBM Plex Sans', 'Segoe UI', sans-serif" font-weight="600" font-size="${size.toFixed(1)}" letter-spacing="${(size * 0.06).toFixed(1)}"${fit}`
    return `<text ${common} y="${(y + 3).toFixed(1)}" fill="#1a0f00" opacity="0.6">${text}</text>
    <text ${common} y="${y.toFixed(1)}" fill="url(#aa-text)" stroke="#6b4510" stroke-width="0.8">${text}</text>`
  }

  // One line while the name is short. A long one ("ACCOUNTING ASSET") goes on
  // two, so the department's name stays large enough to read on a small tile.
  function plateText(text) {
    if (drawn(text) <= 11) {
      const size = Math.min(88, 560 / (drawn(text) * 0.7))
      return line(text, 500, 874 + size * 0.36, size)
    }
    const name = text.replace(/\s+ASSET$/, '')
    const size = Math.min(54, 560 / (drawn(name) * 0.7))
    return line(name, 500, 865, size) + line('ASSET', 500, 910, 36)
  }

  function assetArt(label = 'TCF ASSET', { title = true } = {}) {
    const text = String(label).toUpperCase().replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
    const A = box(470, 700, 250, 190, 250)
    const C = box(470, A.Bt[1] - 16, 150, 125, 125)
    const B = box(705, 732, 150, 150, 160)
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" role="img"${title ? ` aria-label="${text}"` : ' aria-hidden="true"'}>
  <defs>
    <linearGradient id="aa-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff0b8"/><stop offset="0.35" stop-color="#f3c65e"/><stop offset="0.7" stop-color="#c8902e"/><stop offset="1" stop-color="#8a5c16"/></linearGradient>
    <linearGradient id="aa-gold-flat" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#b8841f"/><stop offset="0.5" stop-color="#f7d27a"/><stop offset="1" stop-color="#b8841f"/></linearGradient>
    <linearGradient id="aa-gold-edge" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#c8902e"/><stop offset="0.5" stop-color="#fff0b8"/><stop offset="1" stop-color="#c8902e"/></linearGradient>
    <linearGradient id="aa-gold-band" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbe19a"/><stop offset="0.25" stop-color="#e2ad45"/><stop offset="0.6" stop-color="#9c6a1c"/><stop offset="0.85" stop-color="#d9a441"/><stop offset="1" stop-color="#7a5212"/></linearGradient>
    <linearGradient id="aa-silver-edge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f8ff"/><stop offset="1" stop-color="#8aa2c4"/></linearGradient>
    <linearGradient id="aa-side" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#020a1c"/><stop offset="0.3" stop-color="#0f2d5c"/><stop offset="0.5" stop-color="#1a3f78"/><stop offset="0.75" stop-color="#0c2550"/><stop offset="1" stop-color="#020a1c"/></linearGradient>
    <radialGradient id="aa-top" cx="0.45" cy="0.35" r="0.75"><stop offset="0" stop-color="#1c3f78"/><stop offset="0.6" stop-color="#0b2248"/><stop offset="1" stop-color="#040f26"/></radialGradient>
    <radialGradient id="aa-floor" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#2d8cff" stop-opacity="0.55"/><stop offset="1" stop-color="#2d8cff" stop-opacity="0"/></radialGradient>
    <linearGradient id="aa-plate" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#16345f"/><stop offset="0.5" stop-color="#0a1f42"/><stop offset="1" stop-color="#051330"/></linearGradient>
    <linearGradient id="aa-text" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff4c7"/><stop offset="0.45" stop-color="#f6cf6c"/><stop offset="0.55" stop-color="#d9a13b"/><stop offset="1" stop-color="#ffe29a"/></linearGradient>
    ${boxGradients('aa-a', '#0b2656', '#1b4f9e', '#3f86ea')}
    ${boxGradients('aa-b', '#0d2c63', '#2159b0', '#4a93f2')}
    ${boxGradients('aa-c', '#0e2f68', '#2462bd', '#58a0f5')}
    <filter id="aa-glow" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="7"/></filter>
    <filter id="aa-soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="22"/></filter>
    <filter id="aa-shade" x="-10%" y="-10%" width="120%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="10" flood-color="#000814" flood-opacity="0.7"/></filter>
  </defs>

  <!-- The drawing sits low in its own coordinates; this centres it and fills
       about 86% of the square, the portal artwork's margin. -->
  <g transform="translate(-25 -98) scale(1.05)">

  <!-- light on the floor -->
  <ellipse cx="500" cy="905" rx="430" ry="70" fill="url(#aa-floor)" filter="url(#aa-soft)"/>

  <!-- gold ring -->
  <path d="M85 836 A415 96 0 0 0 915 836 L915 872 A415 96 0 0 1 85 872 Z" fill="url(#aa-gold-band)"/>
  <ellipse cx="500" cy="836" rx="415" ry="96" fill="#6d4a12"/>
  <path d="M85 836 A415 96 0 0 0 915 836" fill="none" stroke="#fff0b8" stroke-width="3" opacity="0.9"/>

  <!-- navy plinth -->
  <path d="M108 760 A392 90 0 0 0 892 760 L892 830 A392 90 0 0 1 108 830 Z" fill="url(#aa-side)"/>
  <path d="M108 830 A392 90 0 0 0 892 830" fill="none" stroke="#39a6ff" stroke-width="10" filter="url(#aa-glow)" opacity="0.9"/>
  <path d="M108 830 A392 90 0 0 0 892 830" fill="none" stroke="#9ad6ff" stroke-width="3"/>
  <ellipse cx="500" cy="760" rx="392" ry="90" fill="url(#aa-top)"/>
  <ellipse cx="500" cy="760" rx="392" ry="90" fill="none" stroke="#2f9bff" stroke-width="14" filter="url(#aa-glow)" opacity="0.85"/>
  <ellipse cx="500" cy="760" rx="392" ry="90" fill="none" stroke="#bfe6ff" stroke-width="3"/>
  <ellipse cx="455" cy="745" rx="300" ry="50" fill="#5aa9ff" opacity="0.08"/>

  <!-- the goods -->
  <g filter="url(#aa-shade)">
    ${drawBox(A, 'aa-a', { label: true })}
    ${drawBox(C, 'aa-c')}
    ${drawBox(B, 'aa-b', { badge: true })}
  </g>

  <!-- nameplate: the department's name, the one thing that changes -->
  <g>
    <rect x="200" y="818" width="600" height="112" rx="18" fill="#030a18" opacity="0.55" transform="translate(0 10)"/>
    <rect x="200" y="818" width="600" height="112" rx="18" fill="url(#aa-gold)"/>
    <rect x="208" y="826" width="584" height="96" rx="12" fill="url(#aa-plate)"/>
    <rect x="208" y="826" width="584" height="96" rx="12" fill="none" stroke="#3aa7ff" stroke-width="2" opacity="0.7"/>
    <rect x="220" y="830" width="560" height="26" rx="10" fill="#ffffff" opacity="0.06"/>
    ${plateText(text)}
  </g>
  </g>
</svg>`
  }

  root.assetArt = assetArt
  if (typeof module !== 'undefined') module.exports = { assetArt }
})(typeof window !== 'undefined' ? window : globalThis)
