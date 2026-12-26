/* Flakebar — snow crystal weather station. Vanilla ES2020, no dependencies. */
(() => {
  'use strict';

  const MIN = '\u2212';
  const $ = (id) => document.getElementById(id);

  const stage = $('stage');
  const canvas = $('crystal');
  const ctx = canvas.getContext('2d');
  const tempEl = $('temp'), humEl = $('hum');
  const tempOut = $('tempOut'), humOut = $('humOut');
  const nameEl = $('crystalName'), readoutLine = $('readoutLine');
  const map = $('map'), mapBands = $('mapBands'), mapGrid = $('mapGrid'), mapAxis = $('mapAxis');
  const curX = $('curX'), curY = $('curY'), curRing = $('curRing'), curDot = $('curDot');
  const chipsEl = $('chips'), shuffleBtn = $('shuffle'), saveBtn = $('save'), copyBtn = $('copy');
  const toast = $('toast'), srLive = $('srLive');
  const captionEl = $('stageCaption');

  const mqReduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  let reduced = !!(mqReduce && mqReduce.matches);
  if (mqReduce && mqReduce.addEventListener) mqReduce.addEventListener('change', (e) => {
    reduced = e.matches;
    if (reduced) { cancelAnim(); stopPulse(); for (const ep of epochs) ep.grown = 1; render(); }
    else if (!pulseId) pulse(performance.now());
  });

  // ---------- deterministic PRNG ----------
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const seedNum = (s) => { const n = parseInt(s, 16); return (Number.isFinite(n) && n > 0) ? n : 1; };
  const randSeed = () => Math.floor(Math.random() * 65536).toString(16).toUpperCase().padStart(4, '0');

  // ---------- morphology (approximate Nakaya diagram) ----------
  function morph(T, H) {
    let kind, name;
    if (T > -3.5) { kind = 'plate'; name = H >= 65 ? 'Sectored plate' : 'Simple plate'; }
    else if (T > -5) { kind = 'needle'; name = H >= 60 ? 'Sheaf of needles' : 'Needle'; }
    else if (T > -8.5) { kind = 'column'; name = H >= 50 ? 'Hollow column' : 'Cold prism'; }
    else if (T > -12) {
      if (H < 38) { kind = 'plate'; name = 'Stellar plate'; }
      else if (H < 60) { kind = 'plate'; name = 'Sectored plate'; }
      else if (H < 80) { kind = 'dendrite'; name = 'Stellar dendrite'; }
      else { kind = 'dendrite'; name = 'Fern dendrite'; }
    } else if (T > -16) {
      if (H < 35) { kind = 'plate'; name = 'Stellar plate'; }
      else if (H < 65) { kind = 'dendrite'; name = 'Stellar dendrite'; }
      else { kind = 'dendrite'; name = 'Fern dendrite'; }
    } else if (T > -22) {
      if (H < 60) { kind = 'plate'; name = 'Sectored plate'; }
      else { kind = 'dendrite'; name = 'Stellar dendrite'; }
    } else {
      if (H >= 70 && T >= -27) { kind = 'capped'; name = 'Capped column'; }
      else { kind = 'column'; name = 'Cold prism'; }
    }
    return { kind, name };
  }

  // ---------- state ----------
  const state = { t: -15, h: 82, seed: '4F2A' };
  // weather memory: one entry per sky — { t, h, span, grown }
  let epochs = [{ t: state.t, h: state.h, span: 1, grown: 1 }];
  let lastWeatherAt = -1e9;
  let animId = 0;
  let view = { w: 0, h: 0, dpr: 1 };

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // Store the same hundredths of a layer that a shared URL can reproduce.
  const layerSpan = (value) => Math.round(clamp(value, 0.05, 2) * 100) / 100;
  const roundT = (t) => Math.round(clamp(t, -30, -1) * 2) / 2;
  const roundH = (h) => Math.round(clamp(h, 0, 100));
  const fmtTemp = (t) => MIN + Math.abs(t).toFixed(1) + ' °C';

  // ---------- canvas sizing ----------
  function resize() {
    const r = stage.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    view = { w, h, dpr };
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    render();
  }

  // ---------- instrument plate ----------
  function drawInstrument(c, w, h) {
    const cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2;
    c.save();
    c.lineWidth = 1;
    const rings = [0.42, 0.62, 0.82];
    for (let i = 0; i < rings.length; i++) {
      c.strokeStyle = i === rings.length - 1 ? 'rgba(127,227,255,0.22)' : 'rgba(127,227,255,0.09)';
      c.beginPath(); c.arc(cx, cy, R * rings[i], 0, Math.PI * 2); c.stroke();
    }
    // crosshair
    c.strokeStyle = 'rgba(127,227,255,0.07)';
    c.beginPath(); c.moveTo(cx - R * 0.96, cy); c.lineTo(cx + R * 0.96, cy); c.moveTo(cx, cy - R * 0.96); c.lineTo(cx, cy + R * 0.96); c.stroke();
    // radial ruler ticks: minor every 15deg (4px), major every 45deg (8px)
    c.strokeStyle = 'rgba(127,227,255,0.22)';
    for (let deg = 0; deg < 360; deg += 15) {
      const a = (deg - 90) * Math.PI / 180;
      const major = deg % 45 === 0;
      const r1 = R * 0.96, r2 = r1 - (major ? 8 : 4);
      c.lineWidth = major ? 1.3 : 0.9;
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      c.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      c.stroke();
    }
    c.restore();
  }

  // ---------- geometry helpers ----------
  function hexPath2(r, rot) {
    const p = new Path2D();
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + rot + i * Math.PI / 3;
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      if (i === 0) p.moveTo(x, y); else p.lineTo(x, y);
    }
    p.closePath();
    return p;
  }

  function addBranch(br, fine, x, y, a, len, depth, rng, spurs, scale) {
    if (len < 1.2 * scale) return;
    const dx = Math.sin(a), dy = -Math.cos(a);
    const ex = x + dx * len, ey = y + dy * len;
    const p = depth === 1 ? br : fine;
    p.moveTo(x, y); p.lineTo(ex, ey);
    if (depth < 3) {
      const n = depth === 1 ? 3 : 2;
      for (let i = 1; i <= n; i++) {
        const t = i / (n + 0.7);
        const px = x + dx * len * t, py = y + dy * len * t;
        const bl = len * (1 - t) * 0.52 * (0.85 + rng() * 0.3);
        addBranch(br, fine, px, py, a + Math.PI / 3, bl, depth + 1, rng, spurs, scale);
        addBranch(br, fine, px, py, a - Math.PI / 3, bl, depth + 1, rng, spurs, scale);
      }
    }
    if (spurs && depth <= 2) {
      for (let i = 1; i <= 3; i++) {
        const t = i / 4;
        const px = x + dx * len * t, py = y + dy * len * t;
        const s = (i % 2) ? 1 : -1;
        const sl = (3.5 + rng() * 3) * scale;
        const sa = a + s * Math.PI / 3;
        fine.moveTo(px, py);
        fine.lineTo(px + Math.sin(sa) * sl, py - Math.cos(sa) * sl);
      }
    }
  }

  function buildDendrite(rng, m, maxR, g, spurs) {
    const fern = m.name === 'Fern dendrite';
    const extent = (fern ? 1.0 : 0.84) * (0.94 + rng() * 0.12);
    // In a layered view even a narrow outer ring needs the arm to reach it.
    const L0 = m.layered ? maxR : maxR * extent;
    const L = L0 * g;
    const spine = new Path2D();
    const tip = new Path2D();
    const br = new Path2D();
    const fine = new Path2D();
    const tips = [];
    if (g > 0.004) {
      spine.moveTo(0, 0); spine.lineTo(0, -L);
      tip.moveTo(0, -L * 0.74); tip.lineTo(0, -L);
      tips.push([0, -L]);
      if (g > 0.08) {
        const step = 0.11 * (1 + (rng() - 0.5) * 0.24);
        for (let t = 0.12; t < 0.94; t += step) {
          const pos = t * L0;
          if (pos > L) break;
          const local = Math.min(1, (L - pos) / (L0 * 0.30) + 0.25);
          const base = 0.42 * (L0 - pos) * (0.88 + rng() * 0.24) * local * (fern ? 1.12 : 1.0);
          for (const s of [-1, 1]) {
            const present = rng() < 0.92 || fern;
            const len = base * (0.88 + rng() * 0.24);
            if (present) {
              const ang = s * Math.PI / 3;
              addBranch(br, fine, 0, -pos, ang, len, 1, rng, spurs, maxR / 255);
              tips.push([Math.sin(ang) * len, -pos - Math.cos(ang) * len]);
            } else { rng(); rng(); }
          }
        }
      }
    }
    return { spine, tip, br, fine, tips };
  }

  function drawDendrite(c, rng, m, maxR, g, glow, spurs) {
    const { spine, tip, br, fine, tips } = buildDendrite(rng, m, maxR, g, spurs);
    c.shadowColor = '#7fe3ff';
    c.shadowBlur = glow ? 14 : 0;
    c.strokeStyle = glow ? 'rgba(127,227,255,0.5)' : 'rgba(234,249,255,0.94)';
    c.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      c.save();
      c.rotate(i * Math.PI / 3);
      c.lineWidth = glow ? 5.2 : 2.1; c.stroke(spine);
      c.lineWidth = glow ? 4.0 : 0.95; c.stroke(tip);
      c.lineWidth = glow ? 4.0 : 1.45; c.stroke(br);
      c.lineWidth = glow ? 3.0 : 0.95; c.stroke(fine);
      if (!glow && tips.length) {
        c.shadowBlur = 0;
        c.fillStyle = 'rgba(234,249,255,0.95)';
        for (const t of tips) { c.beginPath(); c.arc(t[0], t[1], 1.5, 0, Math.PI * 2); c.fill(); }
        c.shadowBlur = 14;
      }
      c.restore();
    }
  }

  // side view: one long slender needle along the vertical axis (tapered elongated hexagon)
  function needleHex(len, w) {
    const hl = len / 2, sw = hl * 0.34;
    const p = new Path2D();
    p.moveTo(0, -hl);
    p.lineTo(w / 2, -sw);
    p.lineTo(w / 2, sw);
    p.lineTo(0, hl);
    p.lineTo(-w / 2, sw);
    p.lineTo(-w / 2, -sw);
    p.closePath();
    return p;
  }

  function drawNeedle(c, rng, m, maxR, g, glow) {
    const sheaf = m.name === 'Sheaf of needles';
    const L = maxR * 1.3 * g;
    if (L < 1) return;
    const w = maxR * 0.055 * g * (0.9 + rng() * 0.2);
    c.shadowColor = '#7fe3ff';
    c.shadowBlur = glow ? 14 : 0;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.fillStyle = glow ? 'rgba(127,227,255,0.4)' : 'rgba(234,249,255,0.88)';
    c.strokeStyle = glow ? 'rgba(127,227,255,0.5)' : 'rgba(234,249,255,0.94)';
    const one = (len, ang) => {
      c.save();
      c.rotate(ang);
      const p = needleHex(len, w);
      c.fill(p);
      c.lineWidth = glow ? 3.2 : 1.1;
      c.stroke(p);
      const ridge = new Path2D();
      ridge.moveTo(0, -len * 0.44);
      ridge.lineTo(0, len * 0.44);
      c.lineWidth = glow ? 2.4 : 0.9;
      c.stroke(ridge);
      c.restore();
    };
    if (sheaf) {
      one(L * 0.62, -8 * Math.PI / 180);
      one(L * 0.62, 8 * Math.PI / 180);
    }
    one(L, 0);
  }

  // side view: single vertical hexagonal prism with rhombus caps
  function drawColumn(c, rng, m, maxR, g, glow) {
    const hollow = m.name === 'Hollow column';
    const bw = maxR * 0.34 * g * (0.96 + rng() * 0.08);
    const hh = maxR * 0.95 * g;
    if (hh < 1) return;
    const capH = Math.min(bw * 0.42, hh * 0.32);
    c.shadowColor = '#7fe3ff';
    c.shadowBlur = glow ? 14 : 0;
    c.lineJoin = 'round';
    const top = new Path2D();
    top.moveTo(0, -hh / 2 - capH);
    top.lineTo(bw / 2, -hh / 2 - capH * 0.25);
    top.lineTo(0, -hh / 2);
    top.lineTo(-bw / 2, -hh / 2 - capH * 0.25);
    top.closePath();
    const bot = new Path2D();
    bot.moveTo(0, hh / 2 + capH);
    bot.lineTo(bw / 2, hh / 2 + capH * 0.25);
    bot.lineTo(0, hh / 2);
    bot.lineTo(-bw / 2, hh / 2 + capH * 0.25);
    bot.closePath();
    const body = new Path2D();
    body.rect(-bw / 2, -hh / 2, bw, hh);
    c.fillStyle = glow ? 'rgba(127,227,255,0.12)' : 'rgba(127,227,255,0.07)';
    c.fill(body); c.fill(top); c.fill(bot);
    c.strokeStyle = glow ? 'rgba(127,227,255,0.5)' : 'rgba(234,249,255,0.94)';
    c.lineWidth = glow ? 4.4 : 2.0;
    c.stroke(body);
    c.lineWidth = glow ? 3.6 : 1.6;
    c.stroke(top); c.stroke(bot);
    const facets = new Path2D();
    for (const fx of [-bw / 3, 0, bw / 3]) {
      facets.moveTo(fx, -hh / 2);
      facets.lineTo(fx, hh / 2);
    }
    c.lineWidth = glow ? 2.6 : 1.0;
    c.stroke(facets);
    if (hollow) {
      const cw = bw * 0.54, ch = hh * 0.68;
      const cav = new Path2D();
      cav.rect(-cw / 2, -ch / 2, cw, ch);
      c.fillStyle = glow ? 'rgba(7,19,31,0.5)' : 'rgba(7,19,31,0.62)';
      c.fill(cav);
      c.strokeStyle = glow ? 'rgba(184,242,255,0.5)' : 'rgba(184,242,255,0.78)';
      c.lineWidth = glow ? 2.4 : 1.2;
      c.stroke(cav);
    }
  }

  // side view: spool — short prism body with wide thin hexagonal plates top and bottom
  function drawCapped(c, rng, m, maxR, g, glow) {
    const s = clamp(g, 0, 1);
    const bw = maxR * 0.28 * s;
    const bh = maxR * 0.5 * g;
    const pw = maxR * 0.85 * s;
    const pt = maxR * 0.14 * s;
    if (bh < 1 || pw < 1) return;
    c.shadowColor = '#7fe3ff';
    c.shadowBlur = glow ? 14 : 0;
    c.lineJoin = 'round';
    const body = new Path2D();
    body.rect(-bw / 2, -bh / 2, bw, bh);
    const plate = (yc, w, th) => {
      const p = new Path2D();
      const hw = w / 2, k = th * 0.55;
      p.moveTo(-hw, yc);
      p.lineTo(-hw + k, yc - th / 2);
      p.lineTo(hw - k, yc - th / 2);
      p.lineTo(hw, yc);
      p.lineTo(hw - k, yc + th / 2);
      p.lineTo(-hw + k, yc + th / 2);
      p.closePath();
      return p;
    };
    const yTop = -bh / 2 - pt / 2, yBot = bh / 2 + pt / 2;
    const pTop = plate(yTop, pw, pt), pBot = plate(yBot, pw, pt);
    c.fillStyle = glow ? 'rgba(127,227,255,0.12)' : 'rgba(127,227,255,0.07)';
    c.fill(body); c.fill(pTop); c.fill(pBot);
    c.strokeStyle = glow ? 'rgba(127,227,255,0.5)' : 'rgba(234,249,255,0.94)';
    c.lineWidth = glow ? 4.2 : 1.9;
    c.stroke(body);
    c.lineWidth = glow ? 4.0 : 1.8;
    c.stroke(pTop); c.stroke(pBot);
    c.lineWidth = glow ? 2.6 : 1.0;
    c.stroke(plate(yTop, pw * 0.62, pt * 0.46));
    c.stroke(plate(yBot, pw * 0.62, pt * 0.46));
  }

  function drawPlate(c, rng, m, maxR, g, glow) {
    const sect = m.name === 'Sectored plate';
    const r = maxR * (m.name === 'Stellar plate' ? 0.34 : 0.27) * g;
    if (r < 0.6) return;
    c.shadowColor = '#7fe3ff';
    c.shadowBlur = glow ? 14 : 0;
    const hp = hexPath2(r, 0);
    c.fillStyle = glow ? 'rgba(127,227,255,0.12)' : 'rgba(127,227,255,0.07)';
    c.fill(hp);
    c.strokeStyle = glow ? 'rgba(127,227,255,0.5)' : 'rgba(234,249,255,0.94)';
    c.lineWidth = glow ? 4.6 : 2.2; c.stroke(hp);
    if (sect) {
      const sp = new Path2D();
      for (let i = 0; i < 6; i++) {
        const a1 = -Math.PI / 2 + i * Math.PI / 3, a2 = a1 + Math.PI / 3;
        sp.moveTo(0, 0);
        sp.lineTo(Math.cos(a1) * r * 0.93, Math.sin(a1) * r * 0.93);
        sp.lineTo(Math.cos(a2) * r * 0.93, Math.sin(a2) * r * 0.93);
        sp.closePath();
      }
      c.fillStyle = glow ? 'rgba(184,242,255,0.18)' : 'rgba(184,242,255,0.13)';
      c.fill(sp);
    }
    const ip = hexPath2(r * 0.55, 0);
    c.lineWidth = glow ? 3 : 1.3; c.stroke(ip);
    const rp = new Path2D();
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 3;
      rp.moveTo(0, 0); rp.lineTo(Math.cos(a) * r * 0.93, Math.sin(a) * r * 0.93);
    }
    c.lineWidth = glow ? 2.6 : 1.0; c.stroke(rp);
    const rim = hexPath2(r * 0.93, 0);
    c.lineWidth = glow ? 2.6 : 1.3; c.stroke(rim);
    if (!glow) {
      c.shadowBlur = 0;
      c.fillStyle = 'rgba(234,249,255,0.95)';
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 3;
        c.beginPath(); c.arc(Math.cos(a) * r, Math.sin(a) * r, 1.6, 0, Math.PI * 2); c.fill();
      }
    }
  }

  function drawCrystalOn(c, cx, cy, maxR, p, m, seedV, H) {
    c.save();
    c.translate(cx, cy);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    const g = clamp(p, 0, 1);
    const spurs = H >= 90;
    for (let pass = 0; pass < 2; pass++) {
      const glow = pass === 0;
      const rng = mulberry32((seedV ^ 0x9E3779B9) >>> 0);
      if (m.kind === 'plate') drawPlate(c, rng, m, maxR, g, glow);
      else if (m.kind === 'needle') drawNeedle(c, rng, m, maxR, g, glow);
      else if (m.kind === 'column') drawColumn(c, rng, m, maxR, g, glow);
      else if (m.kind === 'capped') drawCapped(c, rng, m, maxR, g, glow);
      else drawDendrite(c, rng, m, maxR, g, glow, spurs);
    }
    c.restore();
  }

  function habitExtent(m) {
    if (m.kind === 'needle') return 0.65;
    if (m.kind === 'column') return 0.63;
    if (m.kind === 'capped') return 0.425;
    if (m.kind === 'plate') return m.name === 'Stellar plate' ? 0.34 : 0.27;
    return 1;
  }

  // Draw every weather epoch. Dendrites keep the radial annulus memory;
  // other habits are drawn whole and scaled to fill their layer band.
  function drawEpochs(c, cx, cy, maxR, seedV, list) {
    let totalSpan = 0;
    for (const e of list) totalSpan += e.span;
    if (totalSpan <= 0) return;
    let cum = 0;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      const span = e.span;
      const a = cum / totalSpan;
      const out = (cum + span) / totalSpan;
      const prev = cum;
      cum += span;
      if (e.grown < 0.01) continue;
      const m = morph(e.t, e.h);
      const last = i === list.length - 1;
      const p = last ? e.grown : 1;
      c.save();
      if (m.kind === 'dendrite') {
        const b = last ? (prev + span * e.grown) / totalSpan : out;
        if (b <= a) { c.restore(); continue; }
        const r0 = maxR * a, r1 = maxR * b;
        c.beginPath();
        c.arc(cx, cy, r1, 0, Math.PI * 2, false);
        if (r0 > 0) c.arc(cx, cy, r0, Math.PI * 2, 0, true);
        c.closePath();
        c.clip();
        m.layered = list.length > 1;
        // Reveal the complete branch through the expanding clip in layered views.
        drawCrystalOn(c, cx, cy, maxR, m.layered ? 1 : p, m, seedV, e.h);
      } else {
        const rClip = maxR * out;
        const rScale = rClip / habitExtent(m);
        c.beginPath();
        c.arc(cx, cy, rClip, 0, Math.PI * 2, false);
        c.closePath();
        c.clip();
        drawCrystalOn(c, cx, cy, rScale, p, m, seedV, e.h);
      }
      c.restore();
    }
  }

  let currentMorph = morph(state.t, state.h);

  function render() {
    const { w, h } = view;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    drawInstrument(ctx, w, h);
    const R = Math.min(w, h) / 2;
    drawEpochs(ctx, w / 2, h / 2, R * 0.80, seedNum(state.seed), epochs);
  }

  // ---------- growth animation (last epoch only) ----------
  function cancelAnim() { if (animId) cancelAnimationFrame(animId); animId = 0; }

  function animateLast(from) {
    const L = epochs[epochs.length - 1];
    if (!L) return;
    cancelAnim();
    if (reduced) { L.grown = 1; render(); return; }
    const start = clamp(from === undefined ? 0 : from, 0, 0.999);
    L.grown = start;
    const t0 = performance.now();
    const dur = 1150;
    function step(now) {
      const k = Math.min(1, (now - t0) / dur);
      L.grown = start + (1 - start) * (1 - Math.pow(1 - k, 3));
      render();
      if (k < 1) animId = requestAnimationFrame(step);
      else { animId = 0; L.grown = 1; render(); }
    }
    render();
    animId = requestAnimationFrame(step);
  }

  // ---------- weather memory transitions ----------
  function setWeather(t, h) {
    const nt = roundT(t), nh = roundH(h);
    const L = epochs[epochs.length - 1];
    if (L && performance.now() - lastWeatherAt < 260) {
      L.t = nt; L.h = nh; state.t = nt; state.h = nh; lastWeatherAt = performance.now();
      syncUI(); updateURL();
      if (L.grown < 1 && !animId) animateLast(L.grown); else render();
      return;
    }
    if (!L) {
      epochs = [{ t: nt, h: nh, span: 1, grown: 0 }];
    } else if (L.grown < 0.999) {
      const g0 = clamp(L.grown, 0, 1);
      L.span = layerSpan(L.span * g0);
      L.grown = 1;
      epochs.push({ t: nt, h: nh, span: layerSpan(1 - g0), grown: 0 });
    } else {
      epochs.push({ t: nt, h: nh, span: 0.5, grown: 0 });
    }
    while (epochs.length > 10) epochs.shift();
    const last = epochs[epochs.length - 1];
    state.t = last.t;
    state.h = last.h;
    syncUI();
    updateURL();
    lastWeatherAt = performance.now();
    animateLast(0);
  }

  function resetCrystal(t, h, seed) {
    const nt = roundT(t), nh = roundH(h);
    if (seed !== undefined) state.seed = seed;
    state.t = nt;
    state.h = nh;
    epochs = [{ t: nt, h: nh, span: 1, grown: 0 }];
    syncUI();
    updateURL();
    lastWeatherAt = performance.now();
    animateLast(0);
  }

  // ---------- readout + UI sync ----------
  const PRESETS = [
    { name: 'Fern dendrite', t: -15, h: 92 },
    { name: 'Stellar dendrite', t: -14, h: 58 },
    { name: 'Sectored plate', t: -11, h: 50 },
    { name: 'Simple plate', t: -2.5, h: 40 },
    { name: 'Needle', t: -4.5, h: 55 },
    { name: 'Hollow column', t: -6.5, h: 85 },
    { name: 'Capped column', t: -24, h: 80 },
    { name: 'Cold prism', t: -28, h: 25 }
  ];

  function buildChips() {
    for (const p of PRESETS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = p.name;
      b.setAttribute('aria-pressed', 'false');
      b.dataset.t = String(p.t);
      b.dataset.h = String(p.h);
      b.addEventListener('click', () => {
        resetCrystal(p.t, p.h);
        announce();
      });
      chipsEl.appendChild(b);
    }
  }

  function syncChips() {
    for (const b of chipsEl.children) {
      const active = Math.abs(parseFloat(b.dataset.t) - state.t) < 1e-6 && Math.abs(parseFloat(b.dataset.h) - state.h) <= 0.5;
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function syncCursor() {
    const x = MAP.x(state.t), y = MAP.y(state.h);
    curX.setAttribute('x1', x); curX.setAttribute('x2', x);
    curY.setAttribute('y1', y); curY.setAttribute('y2', y);
    curRing.setAttribute('cx', x); curRing.setAttribute('cy', y);
    curDot.setAttribute('cx', x); curDot.setAttribute('cy', y);
  }

  function encodeEpochs() {
    return epochs.map((e) => e.t.toFixed(1) + ',' + Math.round(e.h) + ',' + layerSpan(e.span).toFixed(2)).join(';');
  }

  let urlTimer = 0;
  function updateURL() {
    clearTimeout(urlTimer);
    urlTimer = setTimeout(() => {
      const qs = '?s=' + state.seed + '&e=' + encodeEpochs();
      try { history.replaceState(null, '', location.pathname + qs + location.hash); } catch (e) { /* file:// or sandbox */ }
    }, 120);
  }

  function syncCaption() {
    if (!captionEl) return;
    let text;
    if (epochs.length > 1) text = epochs.length + ' skies · choose a preset to start over';
    else if (currentMorph.kind === 'needle' || currentMorph.kind === 'column' || currentMorph.kind === 'capped') text = 'Change the weather to grow a new layer';
    else text = 'STAGE · 6-FOLD SYMMETRY · 2.0 MM FIELD';
    captionEl.textContent = text;
  }

  function syncUI() {
    currentMorph = morph(state.t, state.h);
    nameEl.textContent = currentMorph.name;
    readoutLine.textContent = fmtTemp(state.t) + ' · ' + state.h + '% RH · seed ' + state.seed + (epochs.length > 1 ? ' · ' + epochs.length + ' skies' : '');
    tempOut.textContent = fmtTemp(state.t);
    humOut.textContent = state.h + '% RH';
    tempEl.value = String(state.t);
    humEl.value = String(state.h);
    tempEl.style.setProperty('--fill', (((state.t - (-1)) / (-30 - (-1))) * 100) + '%');
    humEl.style.setProperty('--fill', state.h + '%');
    tempEl.setAttribute('aria-valuetext', MIN + Math.abs(state.t).toFixed(1) + ' degrees Celsius');
    humEl.setAttribute('aria-valuetext', state.h + ' percent relative humidity');
    map.setAttribute('aria-valuenow', String(state.t));
    map.setAttribute('aria-valuetext', MIN + Math.abs(state.t).toFixed(1) + ' degrees Celsius, ' + state.h + ' percent humidity. Arrow keys adjust temperature; hold Shift to adjust humidity.');
    document.title = currentMorph.name + ' · ' + fmtTemp(state.t) + ' · Flakebar';
    syncCursor();
    syncChips();
    syncCaption();
  }

  let srTimer = 0;
  function announce() {
    clearTimeout(srTimer);
    srTimer = setTimeout(() => {
      srLive.textContent = currentMorph.name + '. ' + MIN + Math.abs(state.t).toFixed(1) + ' degrees Celsius, ' + state.h + ' percent humidity.' + (epochs.length > 1 ? ' ' + epochs.length + ' weather layers.' : '');
    }, 350);
  }

  // ---------- Nakaya map (SVG) ----------
  const SVGNS = 'http://www.w3.org/2000/svg';
  const MAP = {
    w: 600, h: 160,
    x0: 46, x1: 580, y0: 26, y1: 120,
    x(t) { return this.x0 + ((-1 - t) / 29) * (this.x1 - this.x0); },
    y(h) { return this.y1 - (h / 100) * (this.y1 - this.y0); },
    t(x) { return -1 - ((x - this.x0) / (this.x1 - this.x0)) * 29; },
    h(y) { return ((this.y1 - y) / (this.y1 - this.y0)) * 100; }
  };

  function svgEl(tag, attrs, text) {
    const e = document.createElementNS(SVGNS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function buildMap() {
    // region bands
    const bands = [
      [-1, -3.5, 0, 100, 'rgba(127,227,255,0.10)'],
      [-3.5, -5, 0, 100, 'rgba(127,227,255,0.28)'],
      [-5, -8.5, 0, 100, 'rgba(184,242,255,0.20)'],
      [-8.5, -12, 0, 100, 'rgba(127,227,255,0.10)'],
      [-8.5, -12, 60, 100, 'rgba(127,227,255,0.46)'],
      [-12, -16, 0, 100, 'rgba(127,227,255,0.10)'],
      [-12, -16, 35, 100, 'rgba(127,227,255,0.46)'],
      [-16, -22, 0, 100, 'rgba(127,227,255,0.10)'],
      [-16, -22, 60, 100, 'rgba(127,227,255,0.46)'],
      [-22, -30, 0, 100, 'rgba(184,242,255,0.20)'],
      [-22, -27, 70, 100, 'rgba(184,242,255,0.32)']
    ];
    for (const b of bands) {
      const xa = MAP.x(b[0]), xb = MAP.x(b[1]);
      const ya = MAP.y(b[3]), yb = MAP.y(b[2]);
      mapBands.appendChild(svgEl('rect', { x: Math.min(xa, xb), y: Math.min(ya, yb), width: Math.abs(xb - xa), height: Math.abs(yb - ya), fill: b[4] }));
    }
    // grid
    const grid = [];
    grid.push(svgEl('rect', { x: MAP.x0, y: MAP.y0, width: MAP.x1 - MAP.x0, height: MAP.y1 - MAP.y0, fill: 'none', stroke: 'rgba(127,227,255,0.28)' }));
    for (let t = -5; t >= -30; t -= 5) {
      const x = MAP.x(t);
      grid.push(svgEl('line', { x1: x, y1: MAP.y0, x2: x, y2: MAP.y1 }));
    }
    for (const h of [25, 50, 75]) {
      const y = MAP.y(h);
      grid.push(svgEl('line', { x1: MAP.x0, y1: y, x2: MAP.x1, y2: y, 'stroke-dasharray': '2 4' }));
    }
    grid.forEach((n) => mapGrid.appendChild(n));
    // cursor lines follow the plot box
    curX.setAttribute('y1', MAP.y0 - 4);
    curX.setAttribute('y2', MAP.y1 + 4);
    curY.setAttribute('x1', MAP.x0 - 4);
    curY.setAttribute('x2', MAP.x1 + 4);
    // axis labels
    for (const t of [-1, -5, -10, -15, -20, -25, -30]) {
      mapAxis.appendChild(svgEl('text', { x: MAP.x(t), y: MAP.y1 + 17, 'text-anchor': 'middle', 'font-size': 13, fill: 'rgba(184,242,255,0.72)' }, (t === -1 ? MIN + '1' : MIN + Math.abs(t)) + '°'));
    }
    for (const h of [0, 25, 50, 75, 100]) {
      mapAxis.appendChild(svgEl('text', { x: MAP.x0 - 6, y: MAP.y(h) + 4.5, 'text-anchor': 'end', 'font-size': 12.5, fill: 'rgba(184,242,255,0.72)' }, String(h)));
    }
    mapAxis.appendChild(svgEl('text', { x: MAP.x0 - 6, y: MAP.y0 - 9, 'text-anchor': 'end', 'font-size': 10.5, fill: 'rgba(184,242,255,0.55)', 'letter-spacing': '.05em' }, 'RH%'));
    mapAxis.appendChild(svgEl('text', { x: MAP.x0, y: MAP.h - 8, 'text-anchor': 'start', 'font-size': 10, fill: 'rgba(184,242,255,0.55)', 'letter-spacing': '.06em' }, 'TEMPERATURE (°C)'));
  }

  // map interaction
  let draggingMap = false;
  function mapFromEvent(e) {
    const r = map.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const vx = ((e.clientX - r.left) / r.width) * MAP.w;
    const vy = ((e.clientY - r.top) / r.height) * MAP.h;
    const t = roundT(MAP.t(clamp(vx, MAP.x0, MAP.x1)));
    const h = roundH(MAP.h(clamp(vy, MAP.y0, MAP.y1)));
    setWeather(t, h);
    announce();
  }
  map.addEventListener('pointerdown', (e) => {
    draggingMap = true;
    try { map.setPointerCapture(e.pointerId); } catch (err) {}
    mapFromEvent(e);
    e.preventDefault();
  });
  map.addEventListener('pointermove', (e) => { if (draggingMap) mapFromEvent(e); });
  const endDrag = (e) => {
    if (!draggingMap) return;
    draggingMap = false;
    try { map.releasePointerCapture(e.pointerId); } catch (err) {}
    announce();
  };
  map.addEventListener('pointerup', endDrag);
  map.addEventListener('pointercancel', endDrag);
  map.addEventListener('keydown', (e) => {
    const k = e.key;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(k) === -1) return;
    e.preventDefault();
    if (e.shiftKey) {
      const dh = (k === 'ArrowUp' || k === 'ArrowRight') ? 5 : -5;
      setWeather(state.t, state.h + dh);
    } else {
      const dt = (k === 'ArrowLeft' || k === 'ArrowUp') ? 0.5 : -0.5;
      setWeather(state.t + dt, state.h);
    }
    announce();
  });

  // ---------- cursor pulse (ring) ----------
  let pulseId = 0;
  function pulse(now) {
    pulseId = 0;
    if (reduced) { curRing.setAttribute('r', '9'); curRing.setAttribute('opacity', '0.7'); return; }
    const s = 0.5 + 0.5 * Math.sin(now / 320);
    curRing.setAttribute('r', (8 + s * 5).toFixed(2));
    curRing.setAttribute('opacity', (0.35 + (1 - s) * 0.5).toFixed(2));
    pulseId = requestAnimationFrame(pulse);
  }
  function stopPulse() { if (pulseId) cancelAnimationFrame(pulseId); pulseId = 0; }

  // ---------- events ----------
  tempEl.addEventListener('input', () => {
    setWeather(parseFloat(tempEl.value), state.h);
    announce();
  });
  humEl.addEventListener('input', () => {
    setWeather(state.t, parseFloat(humEl.value));
    announce();
  });
  tempEl.addEventListener('change', announce);
  humEl.addEventListener('change', announce);
  tempEl.addEventListener('keydown', (e) => {
    const k = e.key;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].indexOf(k) === -1) return;
    e.preventDefault();
    let nt = state.t;
    if (k === 'Home') nt = -1;
    else if (k === 'End') nt = -30;
    else {
      const dt = (k === 'ArrowLeft' || k === 'ArrowUp') ? 0.5 : -0.5;
      nt = roundT(state.t + dt);
    }
    if (nt !== state.t) setWeather(nt, state.h);
    announce();
  });

  shuffleBtn.addEventListener('click', () => {
    const t = roundT(-1 - Math.random() * 29);
    const h = roundH(8 + Math.random() * 92);
    resetCrystal(t, h, randSeed());
    announce();
    showToast('New sky · seed ' + state.seed);
  });

  // ---------- toast ----------
  let toastTimer = 0;
  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.classList.remove('show'); toast.textContent = ''; }, 1600);
  }

  // ---------- save PNG ----------
  function slugify(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

  function savePNG() {
    const size = 1200;
    const oc = document.createElement('canvas');
    oc.width = size; oc.height = size;
    const c = oc.getContext('2d');
    if (!c) { showToast('PNG export not supported'); return; }
    const m = morph(state.t, state.h);
    const bg = c.createLinearGradient(0, 0, size, size);
    bg.addColorStop(0, '#07131f'); bg.addColorStop(1, '#0c2136');
    c.fillStyle = bg; c.fillRect(0, 0, size, size);
    const glow = c.createRadialGradient(size / 2, size * 0.46, 0, size / 2, size * 0.46, size * 0.62);
    glow.addColorStop(0, 'rgba(127,227,255,0.10)'); glow.addColorStop(1, 'rgba(127,227,255,0)');
    c.fillStyle = glow; c.fillRect(0, 0, size, size);
    const R = size / 2 * 0.9;
    const finished = epochs.map((e) => ({ t: e.t, h: e.h, span: e.span, grown: 1 }));
    drawEpochs(c, size / 2, size / 2 - 26, R * 0.80, seedNum(state.seed), finished);
    c.save();
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = '600 25px "Avenir Next", "Segoe UI", system-ui, -apple-system, sans-serif';
    c.fillStyle = 'rgba(184,242,255,0.88)';
    let caption = 'FLAKEBAR · ' + m.name + ' · ' + fmtTemp(state.t) + ' · ' + state.h + '%RH · seed ' + state.seed;
    if (epochs.length > 1) caption += ' · ' + epochs.length + ' skies';
    c.fillText(caption, size / 2, size - 44);
    c.font = '500 14px "Avenir Next", "Segoe UI", system-ui, -apple-system, sans-serif';
    c.fillStyle = 'rgba(184,242,255,0.45)';
    c.fillText('BEND THE WEATHER · NAKAYA MORPHOLOGY', size / 2, 46);
    c.restore();
    const fname = 'flakebar-' + slugify(m.name) + '-' + state.seed + '.png';
    const download = (url, revoke) => {
      const a = document.createElement('a');
      a.href = url; a.download = fname;
      document.body.appendChild(a); a.click(); a.remove();
      if (revoke) setTimeout(() => URL.revokeObjectURL(url), 4000);
    };
    if (oc.toBlob) {
      oc.toBlob((blob) => {
        if (blob) download(URL.createObjectURL(blob), true);
        else download(oc.toDataURL('image/png'), false);
        showToast('Saved ' + fname);
      }, 'image/png');
    } else {
      download(oc.toDataURL('image/png'), false);
      showToast('Saved ' + fname);
    }
  }
  saveBtn.addEventListener('click', savePNG);

  // ---------- copy link ----------
  function shareURL() {
    return location.href.split('#')[0].split('?')[0] + '?s=' + state.seed + '&e=' + encodeEpochs();
  }
  function copyLink() {
    const url = shareURL();
    const ok = () => showToast('Link copied');
    const fallback = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const done = document.execCommand && document.execCommand('copy');
        ta.remove();
        if (done) ok(); else { window.prompt('Copy this link:', url); }
      } catch (e) { window.prompt('Copy this link:', url); }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(ok).catch(fallback);
    } else fallback();
  }
  copyBtn.addEventListener('click', copyLink);

  // ---------- specks (14 slow-drifting snow particles) ----------
  function buildSpecks() {
    const host = document.querySelector('.specks');
    if (!host || host.children.length) return;
    for (let i = 0; i < 14; i++) {
      const s = document.createElement('span');
      s.style.setProperty('--x', (Math.random() * 96 + 2).toFixed(2) + '%');
      s.style.setProperty('--s', (1.6 + Math.random() * 2.2).toFixed(2) + 'px');
      s.style.setProperty('--d', (14 + Math.random() * 20).toFixed(2) + 's');
      s.style.setProperty('--dl', (-Math.random() * 30).toFixed(2) + 's');
      s.style.setProperty('--dx', (Math.random() * 60 - 30).toFixed(1) + 'px');
      s.style.setProperty('--o', (0.25 + Math.random() * 0.55).toFixed(2));
      host.appendChild(s);
    }
  }

  // ---------- URL params ----------
  // Returns true when a shared weather history (or legacy t/h) was loaded.
  function readURL() {
    let q;
    try { q = new URLSearchParams(location.search); } catch (e) { return false; }
    const rs = q.get('s');
    if (rs && /^[0-9a-fA-F]{4}$/.test(rs)) state.seed = rs.toUpperCase();
    else state.seed = randSeed();
    const re = q.get('e');
    const list = [];
    if (re) {
      for (const part of re.split(';')) {
        if (list.length >= 10) break;
        const seg = part.split(',');
        if (seg.length < 3) continue;
        const t = parseFloat(seg[0]), h = parseFloat(seg[1]), sp = parseFloat(seg[2]);
        if (!Number.isFinite(t) || !Number.isFinite(h) || !Number.isFinite(sp)) continue;
        list.push({ t: roundT(t), h: roundH(h), span: layerSpan(sp), grown: 1 });
      }
    }
    if (!list.length) {
      const rt = parseFloat(q.get('t'));
      const rh = parseFloat(q.get('h'));
      if (Number.isFinite(rt) || Number.isFinite(rh)) {
        const t = Number.isFinite(rt) ? roundT(rt) : -15;
        const h = Number.isFinite(rh) ? roundH(rh) : 82;
        list.push({ t, h, span: 1, grown: 1 });
      }
    }
    if (list.length) {
      epochs = list;
      const last = epochs[epochs.length - 1];
      state.t = last.t;
      state.h = last.h;
      return true;
    }
    state.t = -15;
    state.h = 82;
    epochs = [{ t: state.t, h: state.h, span: 1, grown: 1 }];
    return false;
  }

  // ---------- resize ----------
  let resizeRaf = 0;
  function scheduleResize() {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => { resizeRaf = 0; resize(); });
  }
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(scheduleResize);
    ro.observe(stage);
  }
  window.addEventListener('resize', scheduleResize);
  window.addEventListener('orientationchange', scheduleResize);

  // ---------- boot ----------
  const shared = readURL();
  buildChips();
  buildMap();
  buildSpecks();
  resize();           // first paint: epochs are at grown=1, completed crystal drawn synchronously
  syncUI();
  syncCursor();
  if (!shared && !reduced) {
    epochs[epochs.length - 1].grown = 0.65;
    animateLast(0.65);
  }
  pulse(0);
})();
