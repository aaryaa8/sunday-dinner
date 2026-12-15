// Wine on the runner. A dinner marked data-wine="spilled" gets one red-wine stain on the cotton
// beside it: either the ring left by a glass foot or a soaked-in spill, chosen and shaped from the
// dinner's date, so the same dinner always has the same stain.
//  - it soaks in once per visit, when it comes into view; then hovering or tapping that dinner
//    re-wets it for a moment and it dries back
//  - older dinners' stains are a little fainter and browner
//  - prefers-reduced-motion: just the dried stain
// Each stain is a small canvas under the words, multiplied over the cloth so the weave and the
// printed border show through. It is computed only when it nears the screen.
(() => {
  "use strict";
  const ARTS = [...document.querySelectorAll('.dinner[data-wine="spilled"][data-date]')];
  if (!ARTS.length) return;
  const runner = ARTS[0].closest(".runner") || ARTS[0].offsetParent;
  if (!runner) return;
  const STILL = matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- seeded randomness and noise ---------- */
  function hashStr(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function perlin(seed) {
    const r = mulberry32(seed), p = new Uint8Array(512), base = new Uint8Array(256), gx = new Float32Array(256), gy = new Float32Array(256);
    for (let i = 0; i < 256; i++) { base[i] = i; const a = r() * Math.PI * 2; gx[i] = Math.cos(a); gy[i] = Math.sin(a); }
    for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0, t = base[i]; base[i] = base[j]; base[j] = t; }
    for (let i = 0; i < 512; i++) p[i] = base[i & 255];
    return (x, y) => {
      let xi = Math.floor(x), yi = Math.floor(y); const xf = x - xi, yf = y - yi; xi &= 255; yi &= 255;
      const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10), v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
      const aa = p[p[xi] + yi], ab = p[p[xi] + yi + 1], ba = p[p[xi + 1] + yi], bb = p[p[xi + 1] + yi + 1];
      const n00 = gx[aa] * xf + gy[aa] * yf, n10 = gx[ba] * (xf - 1) + gy[ba] * yf;
      const n01 = gx[ab] * xf + gy[ab] * (yf - 1), n11 = gx[bb] * (xf - 1) + gy[bb] * (yf - 1);
      const a0 = n00 + (n10 - n00) * u, a1 = n01 + (n11 - n01) * u;
      return (a0 + (a1 - a0) * v) * 1.41;
    };
  }
  const fbm = (n, x, y, oct) => { let s = 0, a = 1, f = 1, w = 0; for (let i = 0; i < oct; i++) { s += a * n(x * f + i * 17.3, y * f - i * 9.1); w += a; a *= 0.5; f *= 2.03; } return s / w; };
  const clamp01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
  const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const hex = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
  const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

  // what the dye looks like on white at full strength; how much dye there is goes in alpha
  const COL = {
    fresh: hex("#650C34"),     // wet wine, purple-red
    rim: hex("#5A1E38"),       // the dried tide line, where the pigment piles up
    body: hex("#8F566C"),      // the paler dried inside, mauve
    agedRim: hex("#74485A"),   // a few months on: browner, greyer
    agedBody: hex("#97707F"),
  };

  /* ---------- recipes: a stain is a few "pools" (wet areas) or "rings" ---------- */
  function pool(r, o) {
    const la = r() * 6.283;
    return Object.assign({
      type: "pool", ox: r() * 100, oy: r() * 100, edge: 1, leanX: Math.cos(la), leanY: Math.sin(la), ex: 1, eAng: 0,
      warp: 0.14, jag: 0.03, finger: 0.025, interior: 0.22, rimA: 0.5, rimL: 2.2, tides: 0, centre: 0.8,
      t0: 0, fast: 0, rhoFast: 0, slow: 1.3, dry0: 0.9, dryDur: 1.3, strength: 1,
    }, o);
  }
  function ring(r, o) {
    return Object.assign({
      type: "ring", th0: r() * 6.283, span: 4.4 + r() * 1.6, taper: 0.5 + r() * 0.5, hw: 3.4, warp: 0.05, jag: 0.12, finger: 0.25,
      interior: 0.2, rimA: 0.68, rimL: 1.1, tides: 0, centre: 1,
      t0: 0, fast: 0.25, rhoFast: 0.55, slow: 0.9, dry0: 0.7, dryDur: 1.3, strength: 1,
    }, o);
  }

  function recipe(kind, date, s) {
    const r = mulberry32(hashStr(date + "|" + kind));
    const els = [];
    if (kind === "soak") {
      const R = (28 + r() * 15) * s, form = r();
      const base = { warp: 0.2, interior: 0.22 + r() * 0.06, rimA: 0.55 + r() * 0.15, rimL: (1.5 + r() * 1.0) * Math.max(s, 0.8), slow: 1.5, dry0: 1.0, dryDur: 1.3 };
      els.push(pool(r, Object.assign({ radial: true, cx: 0, cy: 0, R, edge: 1.15, ex: 1 + r() * 0.25, eAng: r() * 3.14, tides: 1 + (r() * 2.5 | 0) }, base)));
      if (form < 0.45) { // more wine run into it, merged into one outline
        const nm = 1 + (r() * 2.2 | 0);
        for (let q = 0; q < nm; q++) {
          const a = r() * 6.283, d = R * (0.5 + r() * 0.4), R2 = R * (0.28 + r() * 0.3);
          els.push(pool(r, Object.assign({}, base, { cx: Math.cos(a) * d, cy: Math.sin(a) * d, R: R2, t0: 0.15, slow: 1.2 })));
        }
      } else if (form < 0.7) { // a drop or two from the bottle, irregular (a neat shrinking row reads as a thought bubble)
        const a = r() * 6.283; let d = R * (1.35 + r() * 0.4);
        const nk = 1 + (r() * 2 | 0);
        for (let q = 0; q < nk; q++) {
          const aa = a + (r() - 0.5) * 0.5, Rk = (1.8 + r() * 3.2) * s;
          els.push(pool(r, { g: 2, cx: Math.cos(aa) * d, cy: Math.sin(aa) * d, R: Rk, ex: 1 + r() * 0.25, eAng: aa, edge: 0.5, warp: 0.1, jag: 0.05, finger: 0.02, interior: 0.3, rimA: 0.45, rimL: 1.2, centre: 1, t0: 0.35 + q * 0.18, slow: 0.6, dry0: 1.0, dryDur: 1.1 }));
          d += (16 + r() * 26) * s;
        }
      } else { // spilled on twice: an older, fainter stain under this one, each with its own rim
        const a = r() * 6.283, d = R * (0.8 + r() * 0.35);
        els.push(pool(r, Object.assign({}, base, { g: 1, radial: true, cx: Math.cos(a) * d, cy: Math.sin(a) * d, R: R * (0.7 + r() * 0.25), edge: 1.1, ex: 1 + r() * 0.3, eAng: r() * 3.14, strength: 0.55, t0: 0.5, slow: 1.1 })));
      }
    } else {
      const Rg = (27 + r() * 9) * s;
      const g = ring(r, { cx: 0, cy: 0, R: Rg, hw: (3.2 + r() * 1.6) * Math.max(s, 0.75), interior: 0.14 + r() * 0.08, rimA: 0.55 + r() * 0.15 });
      els.push(g);
      if (r() < 0.6) { // set down a second time, a little off
        const a = r() * 6.283, d = (4 + r() * 9) * s;
        els.push(ring(r, { cx: Math.cos(a) * d, cy: Math.sin(a) * d, R: Rg * (0.98 + r() * 0.04), hw: g.hw * 0.75, span: 1.0 + r() * 1.6, strength: 0.55, t0: 0.12, interior: g.interior * 0.7, rimA: g.rimA * 0.75 }));
      }
      if (r() < 0.75) { // a run down the outside of the glass, pooled where the foot touched
        const a = g.th0 + g.span * (0.25 + r() * 0.5), Rd = (3 + r() * 3.5) * s;
        els.push(pool(r, { cx: Math.cos(a) * (Rg + Rd * 0.6), cy: Math.sin(a) * (Rg + Rd * 0.6), R: Rd, ex: 1.1 + r() * 0.25, eAng: a, edge: 0.5, warp: 0.1, jag: 0.05, finger: 0.06, interior: 0.22, rimA: 0.5, rimL: 1.3, centre: 1, t0: 0.3, slow: 0.9, dry0: 0.9, dryDur: 1.2 }));
      }
    }
    return els;
  }

  /* ---------- the per-pixel field ---------- */
  // For each canvas pixel with any wine: when the wet front arrives (T), when it starts to dry (D0),
  // how much dye while wet (dw) and once dry (df), and the dried colour. Kept only for those pixels.
  function buildField(els, seedStr, box, dpr, age, weaveAt) {
    const W = Math.ceil(box.w * dpr), H = Math.ceil(box.h * dpr), N = W * H;
    const seed = hashStr(seedStr);
    const nA = perlin(seed ^ 0x9e37), nB = perlin(seed ^ 0x51ed), nC = perlin(seed ^ 0x2b7f), nM = perlin(seed ^ 0x7a11),
      nG = perlin(seed ^ 0x3c6e), nT = perlin(seed ^ 0x6d2a), nO = perlin(seed ^ 0x1f45);
    const T = new Float32Array(N).fill(1e9), D0 = new Float32Array(N), Dw = new Float32Array(N), Df = new Float32Array(N), Rm = new Float32Array(N);
    const groups = [];
    for (const el of els) (groups[el.g || 0] ||= []).push(el);
    const gDf = new Float32Array(N), gDw = new Float32Array(N), gT = new Float32Array(N), gD0 = new Float32Array(N), gRm = new Float32Array(N);
    for (const grp of groups) {
      if (!grp) continue;
      gDf.fill(0); gDw.fill(0); gT.fill(1e9);
      for (let j = 0; j < H; j++) {
        const y = box.y + (j + 0.5) / dpr;
        for (let i = 0; i < W; i++) {
          const x = box.x + (i + 0.5) / dpr;
          const wx = fbm(nA, x / 30, y / 30, 3), wy = fbm(nB, x / 30 + 40, y / 30, 3);   // shared wander, so merged pools agree
          const jagN = nC(x / 2.4, y / 2.4) * 0.25 + nC(x / 6, y / 6) * 0.5 + nC(x / 13 + 50, y / 13) * 0.6;
          // the wine runs a little further along a thread here and there
          const fiber = Math.max(0, nT(x / 11, y / 2.6) - 0.45) + Math.max(0, nT(x / 2.6 + 70, y / 11) - 0.45);
          let best = 1e9, bestEl = null, bestScale = 1, bestTheta = 0, bestSide = 1, bestFade = 1, tMin = 1e9;
          for (let e = 0; e < grp.length; e++) {
            const el = grp[e];
            let dx = x - el.cx + wx * el.warp * el.R, dy = y - el.cy + wy * el.warp * el.R;
            if (Math.abs(dx) > el.R * 3 + 30 || Math.abs(dy) > el.R * 3 + 30) continue;
            let rho, scale, th, sideK = 1, ringFade = 1;
            if (el.type === "pool") {
              if (el.ex !== 1) {
                const c = Math.cos(el.eAng), sn = Math.sin(el.eAng), u = (dx * c + dy * sn) / el.ex, v = -dx * sn + dy * c;
                dx = u * c - v * sn; dy = u * sn + v * c;
              }
              th = Math.atan2(dy, dx);
              // an outline with bays and lobes at several sizes, sampled round a circle so it closes
              const ct = Math.cos(th), sn = Math.sin(th);
              let rr = 1;
              rr += el.edge * (0.15 * nO(ct * 1.2 + el.ox, sn * 1.2 + el.oy) + 0.09 * nO(ct * 2.6 + el.ox + 30, sn * 2.6 + el.oy)
                + 0.035 * nO(ct * 5 + el.ox + 60, sn * 5 + el.oy) + 0.01 * nO(ct * 10 + el.ox + 90, sn * 10 + el.oy));
              scale = el.R * rr;
              rho = Math.hypot(dx, dy) / scale;
            } else {
              th = Math.atan2(dy, dx);
              const rel = ((th - el.th0) % 6.2832 + 6.2832) % 6.2832;
              let cov = rel > el.span ? 0 : smooth(0, el.taper, rel) * smooth(0, el.taper, el.span - rel);
              const ct = Math.cos(th), sn = Math.sin(th);
              // where the foot barely touched: a faint, broken trace, not a clean gap
              cov = Math.max(cov, el.strength > 0.8 ? 0.3 * smooth(0.1, 0.5, nC(ct * 3.5 + 21, sn * 3.5)) : 0);
              // band width wanders round the ring (not one smooth crescent)
              cov *= 0.55 + 0.6 * (0.5 + 0.5 * nM(ct * 2.4 + el.cx * 0.05, sn * 2.4)) + 0.35 * nA(ct * 6 + 3, sn * 6);
              cov *= smooth(-0.75, -0.35, nB(ct * 2.6 + 11, sn * 2.6 - el.cy * 0.05));   // the odd dry break
              const hw = el.hw * Math.max(0, cov);
              if (hw < 0.4) continue;
              scale = hw;
              const dr = Math.hypot(dx, dy) - el.R;
              rho = Math.abs(dr) / hw;
              sideK = smooth(0.12, 0.6, cov) * (dr > 0 ? 1 : 0.6);                 // the outer edge is the crisp one
              ringFade = smooth(0.08, 0.45, cov);
            }
            rho += jagN * el.jag - fiber * el.finger * smooth(0.7, 1.05, rho);
            const rq = Math.max(0, rho + 0.05 * jagN);
            const t = el.t0 + (rq < el.rhoFast ? el.fast * rq / Math.max(el.rhoFast, 1e-3) : el.fast + el.slow * Math.pow((rq - el.rhoFast) / (1 - el.rhoFast), 2));
            if (t < tMin) tMin = t;
            if (best < 1e8 && el.type === "pool" && bestEl.type === "pool") {   // merge pools into one outline
              const k = 0.25, h = clamp01(0.5 + 0.5 * (best - rho) / k), m = rho * h + best * (1 - h) - k * h * (1 - h);
              if (rho < best) { bestEl = el; bestScale = scale; bestTheta = th; bestSide = 1; bestFade = 1; }
              best = m;
            } else if (rho < best) { best = rho; bestEl = el; bestScale = scale; bestTheta = th; bestSide = sideK; bestFade = ringFade; }
          }
          if (!bestEl) continue;
          const el = bestEl, rho = best, scale = bestScale;
          const dIn = (1 - rho) * scale;                                     // px inside the dye edge
          if (dIn < -1.2) continue;
          const idx = j * W + i, str = el.strength * bestFade;
          const mottle = 0.5 + 0.5 * fbm(nM, x / 16, y / 16, 3);
          const blot = smooth(0.05, 0.35, fbm(nM, x / 9 + 100, y / 9, 2));  // patches where a little more dye settled
          const weave = weaveAt(x, y);
          const grain = (0.9 + 0.2 * (0.5 + 0.5 * nG(x / 0.9, y / 0.9))) * weave;
          const rimVar = 0.55 + 0.9 * (0.5 + 0.5 * nM(Math.cos(bestTheta) * 1.7 + 31, Math.sin(bestTheta) * 1.7 + el.cx * 0.02));
          const rimL = el.rimL * (1 + age * 0.8) * (0.7 + 0.6 * (0.5 + 0.5 * nB(x / 11, y / 11 + 5)));
          const lean = el.type === "pool" ? 1 + 0.35 * clamp01(((x - el.cx) * el.leanX + (y - el.cy) * el.leanY) / el.R) : 1;
          // dried inside: paler toward the middle, but still clearly stained
          const toward = el.centre + (1 - el.centre) * clamp01(rho);
          let body = el.interior * (0.72 + 0.4 * mottle + 0.25 * blot) * lean * toward + el.rimA * 0.12 * Math.exp(-Math.max(0, dIn) / 4);
          const rim = el.rimA * rimVar * bestSide * Math.exp(-Math.max(0, dIn) / rimL);
          for (let k = 0; k < el.tides; k++) {   // tide lines from drying in stages: partial, not concentric
            const at = 0.5 + 0.17 * k + 0.07 * nA(x / 20 + k * 13, y / 20), there = smooth(-0.1, 0.25, nT(x / 26 + k * 7, y / 26 - k * 3));
            const d = (at - rho) * scale;
            if (d > -1.5) body += there * 0.08 * (d > 0 ? Math.exp(-d / 1.6) : Math.exp(-(d * d) / 0.5));
          }
          const inside = smooth(-0.7, 0.7, dIn);
          const dye = (body + rim) * inside;
          gDf[idx] = Math.min(0.8, dye * grain * str * (1 - age * 0.4));
          gRm[idx] = clamp01(rim / (body + rim + 1e-4));
          // wet: darker and deeper, uneven with the soaking, a little more toward the moving edge;
          // the weave shows less through wet cloth
          gDw[idx] = Math.min(0.85, (0.28 + 0.3 * mottle + 0.12 * blot) * (0.88 + 0.2 * clamp01(rho)) * inside * Math.pow(grain, 0.35) * str);
          gT[idx] = tMin;
          gD0[idx] = el.dry0 + el.dryDur * 0.45 * clamp01(rho);              // the middle gives up its dye first
        }
      }
      const lead = grp[0];
      if (lead.radial) {
        // one wet front from where the wine landed, reaching every part of the outline together
        const NB = 360, rEdge = new Float32Array(NB), ox = (lead.cx - box.x) * dpr, oy = (lead.cy - box.y) * dpr;
        for (let k = 0; k < N; k++) if (gDf[k] > 0.02) {
          const px = (k % W) - ox, py = ((k / W) | 0) - oy, b = ((Math.atan2(py, px) / 6.2832 + 1) * NB | 0) % NB, rr = Math.hypot(px, py);
          if (rr > rEdge[b]) rEdge[b] = rr;
        }
        const sm = new Float32Array(NB);
        for (let b = 0; b < NB; b++) { let m = 0; for (let q = -6; q <= 6; q++) m = Math.max(m, rEdge[(b + q + NB) % NB]); sm[b] = m || 1; }
        for (let k = 0; k < N; k++) {
          if (gDf[k] <= 0 && gDw[k] <= 0) continue;
          const px = (k % W) - ox, py = ((k / W) | 0) - oy, b = ((Math.atan2(py, px) / 6.2832 + 1) * NB | 0) % NB;
          const q = Math.hypot(px, py) / sm[b];
          const rq = Math.max(0, q + 0.06 * nC((k % W) / dpr / 7, ((k / W) | 0) / dpr / 7));
          gT[k] = lead.t0 + lead.slow * Math.pow(rq, 1.8);
          gD0[k] = lead.dry0 + lead.dryDur * 0.45 * clamp01(q);
        }
      }
      for (let k = 0; k < N; k++) {   // a second spill lies over the first: dye adds up, each keeps its rim
        const df = gDf[k], dw = gDw[k];
        if (df <= 0 && dw <= 0) continue;
        if (df > Df[k]) Rm[k] = gRm[k];
        Df[k] = 1 - (1 - Df[k]) * (1 - df);
        Dw[k] = 1 - (1 - Dw[k]) * (1 - dw);
        if (gT[k] < T[k]) T[k] = gT[k];
        if (gD0[k] > D0[k]) D0[k] = gD0[k];
      }
    }
    // keep only the pixels with wine, packed small
    let n = 0;
    for (let k = 0; k < N; k++) if (Df[k] > 0.002 || Dw[k] > 0.002) n++;
    const f = { W, H, n, idx: new Int32Array(n), T: new Float32Array(n), D0: new Float32Array(n), dw: new Uint8Array(n), df: new Uint8Array(n), rgb: new Uint8Array(n * 3), dryDur: els[0].dryDur };
    const rimC = mix3(COL.rim, COL.agedRim, age), bodyC = mix3(COL.body, COL.agedBody, age);
    for (let k = 0, m = 0; k < N; k++) {
      if (!(Df[k] > 0.002 || Dw[k] > 0.002)) continue;
      const c = mix3(bodyC, rimC, Math.pow(Rm[k], 0.8));
      f.idx[m] = k; f.T[m] = T[k]; f.D0[m] = D0[k]; f.dw[m] = Dw[k] * 255; f.df[m] = Df[k] * 255;
      f.rgb[m * 3] = c[0] * 255; f.rgb[m * 3 + 1] = c[1] * 255; f.rgb[m * 3 + 2] = c[2] * 255;
      m++;
    }
    return f;
  }

  // Draw the stain t seconds after it landed (t = Infinity: dried). wet (0..1) re-wets a dried stain.
  function paint(st, t, wet = 0) {
    const f = st.field, img = st.ctx.createImageData(f.W, f.H), d = img.data, fr = COL.fresh, dried = !f.T;
    for (let m = 0; m < f.n; m++) {
      const k = f.idx[m] * 4;
      let arrived = 1, dry = 1, front = 0;
      if (!dried) {
        const T = f.T[m];
        arrived = smooth(T, T + 0.1, t);
        if (arrived <= 0) continue;
        dry = smooth(f.D0[m], f.D0[m] + f.dryDur, t);
        if (t - T < 0.18 && dry < 0.5) front = 0.1 * (1 - (t - T) / 0.18);   // pigment carried at the advancing edge
      }
      if (wet > 0) dry = Math.min(dry, 1 - wet);
      const a = ((f.dw[m] / 255 + front) * (1 - dry) + (f.df[m] / 255) * dry) * arrived;
      d[k] = (fr[0] * 255) * (1 - dry) + f.rgb[m * 3] * dry;
      d[k + 1] = (fr[1] * 255) * (1 - dry) + f.rgb[m * 3 + 1] * dry;
      d[k + 2] = (fr[2] * 255) * (1 - dry) + f.rgb[m * 3 + 2] * dry;
      d[k + 3] = Math.min(1, a) * 255;
    }
    st.ctx.putImageData(img, 0, 0);
  }

  /* ---------- the runner's weave, from its own cotton photo ---------- */
  const weave = { at: () => 1, ready: null };
  function loadWeave() {
    return weave.ready ||= new Promise((res) => {
      const bg = getComputedStyle(runner, "::before").backgroundImage;
      const m = /url\(["']?([^"')]+)["']?\)/.exec(bg || "");
      if (!m) return res();
      const im = new Image();
      im.onload = () => {
        try {
          const n = Math.min(im.naturalWidth, im.naturalHeight), c = document.createElement("canvas"); c.width = c.height = n;
          const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(im, 0, 0);
          const px = g.getImageData(0, 0, n, n).data, L = new Float32Array(n * n);
          for (let i = 0; i < n * n; i++) L[i] = px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11;
          // high-pass: thread against gap, without the photo's slow light changes
          const B = new Float32Array(n * n), tmp = new Float32Array(n * n), r = 5;
          for (let y = 0; y < n; y++) { let acc = 0; for (let x = -r; x <= r; x++) acc += L[y * n + ((x + n) % n)]; for (let x = 0; x < n; x++) { tmp[y * n + x] = acc / (2 * r + 1); acc += L[y * n + ((x + r + 1) % n)] - L[y * n + ((x - r + n) % n)]; } }
          for (let x = 0; x < n; x++) { let acc = 0; for (let y = -r; y <= r; y++) acc += tmp[((y + n) % n) * n + x]; for (let y = 0; y < n; y++) { B[y * n + x] = acc / (2 * r + 1); acc += tmp[((y + r + 1) % n) * n + x] - tmp[((y - r + n) % n) * n + x]; } }
          let v = 0; for (let i = 0; i < n * n; i++) { L[i] -= B[i]; v += L[i] * L[i]; }
          const sd = Math.sqrt(v / (n * n)) || 1;
          const tile = parseFloat(getComputedStyle(runner, "::before").backgroundSize) || 400, k = n / tile;
          weave.at = (x, y) => { const u = ((Math.floor(x * k) % n) + n) % n, w = ((Math.floor(y * k) % n) + n) % n; return Math.max(0.7, Math.min(1.3, 1 - 0.15 * L[w * n + u] / sd)); };
        } catch (e) { /* plain grain then */ }
        res();
      };
      im.onerror = () => res();
      im.src = m[1];
    });
  }

  /* ---------- placing a stain beside its dinner, from layout (not transformed) boxes ---------- */
  function offsetIn(el, anc) { // el's layout box relative to anc, ignoring transforms
    let x = 0, y = 0, e = el;
    while (e && e !== anc) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent; }
    return e === anc ? { x, y, w: el.offsetWidth, h: el.offsetHeight } : null;
  }
  function textRects(arts, ref) { // line boxes of the words, relative to ref's corner
    const out = [];
    for (const a of arts) {
      if (!a) continue;
      a.querySelectorAll("h2, .menu li, p.menu, .note, .no, .tally").forEach((el) => {
        const range = document.createRange(); range.selectNodeContents(el);
        for (const r of range.getClientRects()) if (r.width > 1) out.push({ l: r.left - ref.left - 5, t: r.top - ref.top - 4, r: r.right - ref.left + 5, b: r.bottom - ref.top + 4 });
      });
    }
    return out;
  }
  function onWords(cx, cy, circles, rects) {
    let hit = 0, tot = 0;
    for (const c of circles) for (let a = 0; a < 6.283; a += 0.5) for (const f of [0.35, 0.7, 1.05]) {
      const x = cx + c.cx + Math.cos(a) * c.R * f, y = cy + c.cy + Math.sin(a) * c.R * f;
      tot++;
      for (const r of rects) if (x > r.l && x < r.r && y > r.t && y < r.b) { hit++; break; }
    }
    return hit / Math.max(1, tot);
  }
  const beyond = (cx, circles, lo, hi) => { let o = 0; for (const c of circles) { const x = cx + c.cx; o += Math.max(0, lo - (x - c.R)) + Math.max(0, x + c.R - hi); } return o; };

  /* ---------- set up ---------- */
  const stains = [];
  const played = new Set();      // dates whose entrance has run this visit
  const newest = Math.max(...[...document.querySelectorAll("[data-date]")].map((a) => Date.parse(a.dataset.date) || 0));
  let io = null, near = null;

  function setup() {
    for (const st of stains) { cancelAnimationFrame(st.raf); clearTimeout(st.wait); st.cv.remove(); }
    stains.length = 0;
    io?.disconnect(); near?.disconnect();
    const rs = getComputedStyle(runner);
    const edgePx = parseFloat(rs.getPropertyValue("--edge")) || 96, hem = edgePx * 0.0957;
    const RW = runner.clientWidth;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const s = Math.max(0.62, Math.min(1, ARTS[0].offsetWidth / 540));
    const placed = [];
    for (const art of ARTS) {
      const A = offsetIn(art, runner);
      if (!A || !A.w) continue;
      const date = art.dataset.date;
      const rnd = mulberry32(hashStr(date + "|place"));
      const kind = mulberry32(hashStr(date + "|kind"))() < 0.5 ? "ring" : "soak";
      const age = clamp01((newest - Date.parse(date)) / (864e5 * 240));
      const els = recipe(kind, date, s);
      const circles = els.map((e) => ({ cx: e.cx, cy: e.cy, R: (e.type === "ring" ? e.R + e.hw : e.R * (e.ex || 1) * 1.15) * 1.1 }));
      // everything below in the dinner's own coordinates
      const ref = art.getBoundingClientRect();
      const rects = textRects([art.previousElementSibling, art, art.nextElementSibling], ref);
      const imgEl = art.querySelector(".print"), P = imgEl ? offsetIn(imgEl, art) : null;
      const pad = parseFloat(rs.paddingRight) - edgePx;   // cotton between the words and the border
      const cottonL = edgePx - A.x, cottonR = RW - edgePx - A.x, clothL = hem + 3 - A.x, clothR = RW - hem - 3 - A.x;
      const cands = [];
      const yMid = P ? P.y + P.h * (0.25 + rnd() * 0.6) : A.h * (0.3 + rnd() * 0.5);
      cands.push([A.w + pad * (0.3 + rnd() * 0.7), yMid]);                     // right margin
      cands.push([-pad * (0.3 + rnd() * 0.7), A.h * (0.2 + rnd() * 0.7)]);      // left margin
      if (P) {
        cands.push([P.x - 4 + rnd() * 24, P.y + P.h - 8 + rnd() * 18]);            // under the print's left corner
        cands.push([P.x + P.w * (0.3 + rnd() * 0.5), P.y + P.h + 4 + rnd() * 14]); // just below the print
        cands.push([P.x - 14 - rnd() * 20, P.y + P.h * (0.4 + rnd() * 0.4)]);    // in the gap left of the print
      }
      cands.push([A.w * (0.35 + rnd() * 0.4), A.h + 20]);                       // between dinners
      let best = null, bestScore = 1e9;
      cands.forEach(([cx, cy], i) => {
        let score = onWords(cx, cy, circles, rects) * 100 + beyond(cx, circles, clothL, clothR) * 2
          + beyond(cx, circles, cottonL, cottonR) * (kind === "ring" ? 0.8 : 0.08)   // rings stay on the cotton, where they show
          + rnd() * 3 + i * 0.4;
        for (const p of placed) { const d = Math.hypot(p[0] - (A.x + cx), p[1] - (A.y + cy)); if (d < 140) score += 140 - d; }
        if (score < bestScore) { bestScore = score; best = [cx, cy]; }
      });
      placed.push([A.x + best[0], A.y + best[1]]);
      // canvas bounds round the footprint, cropped to the cloth
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const c of circles) { x0 = Math.min(x0, c.cx - c.R * 1.2 - 8); y0 = Math.min(y0, c.cy - c.R * 1.2 - 8); x1 = Math.max(x1, c.cx + c.R * 1.2 + 8); y1 = Math.max(y1, c.cy + c.R * 1.2 + 8); }
      x0 = Math.max(x0, clothL - best[0]); x1 = Math.min(x1, clothR - best[0]);
      if (x1 - x0 < 8) continue;
      const box = { x: Math.floor(x0), y: Math.floor(y0), w: Math.ceil(x1 - Math.floor(x0)), h: Math.ceil(y1 - Math.floor(y0)) };
      const cv = document.createElement("canvas");
      cv.className = "stain";
      cv.setAttribute("aria-hidden", "true");
      cv.width = Math.ceil(box.w * dpr); cv.height = Math.ceil(box.h * dpr);
      cv.style.cssText = `left:${Math.round(best[0] + box.x)}px;top:${Math.round(best[1] + box.y)}px;width:${cv.width / dpr}px;height:${cv.height / dpr}px`;
      art.appendChild(cv);
      // weave coordinates: the cotton tile starts at the inside edge of the left border
      const wx = A.x + Math.round(best[0] + box.x) - box.x - (edgePx - 1), wy = A.y + Math.round(best[1] + box.y) - box.y;
      stains.push({ art, cv, ctx: cv.getContext("2d"), els, box, dpr, date, kind, age, wx, wy, field: null, state: "idle", raf: 0, wait: 0 });
    }
    observe();
  }

  function ensureField(st) {
    if (st.field) return st.field;
    const ox = st.wx, oy = st.wy;
    st.field = buildField(st.els, st.date, st.box, st.dpr, st.age, (x, y) => weave.at(x + ox, y + oy));
    return st.field;
  }
  function dried(st) { // final state; keep only what a re-wet needs
    ensureField(st);
    paint(st, Infinity);
    st.state = "dry";
    played.add(st.date);
    if (STILL) st.field = null; else { st.field.T = null; st.field.D0 = null; }
  }
  const END = 3.2;
  function enter(st) {
    if (st.state !== "idle") return;
    if (STILL || played.has(st.date)) return dried(st);
    ensureField(st);
    st.state = "entering";
    const t0 = performance.now();
    const step = (now) => {
      const t = (now - t0) / 1000;
      if (t >= END) return dried(st);
      paint(st, t);
      st.raf = requestAnimationFrame(step);
    };
    st.raf = requestAnimationFrame(step);
  }
  function rewet(st) {
    if (STILL || st.state !== "dry" || !st.field) return;
    cancelAnimationFrame(st.raf);
    const t0 = performance.now(), amount = 0.55;
    const step = (now) => {
      const t = (now - t0) / 1000;
      const w = amount * (t < 0.25 ? smooth(0, 0.25, t) : 1 - smooth(0.25, 2.0, t));
      paint(st, Infinity, w);
      if (t < 2.0) st.raf = requestAnimationFrame(step); else paint(st, Infinity);
    };
    st.raf = requestAnimationFrame(step);
  }

  function observe() {
    const find = (el) => stains.find((s) => s.cv === el);
    if (!("IntersectionObserver" in window)) { stains.forEach(dried); return; }
    // work out a stain a little before it is needed
    near = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) {
        const st = find(e.target); near.unobserve(e.target);
        if (st) (window.requestIdleCallback || setTimeout)(() => { if (st.cv.isConnected) { ensureField(st); if (STILL || played.has(st.date)) dried(st); } });
      }
    }, { rootMargin: "500px 0px" });
    // play when it has been in view for a moment (not while the radish scrolls past it)
    io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const st = find(e.target);
        if (!st || st.state !== "idle") continue;
        const enough = e.intersectionRatio >= 0.5 || (e.isIntersecting && e.intersectionRect.height >= innerHeight * 0.5);
        clearTimeout(st.wait);
        if (enough) st.wait = setTimeout(() => enter(st), 180);
      }
    }, { threshold: [0, 0.25, 0.5, 0.75, 1] });
    for (const st of stains) { near.observe(st.cv); io.observe(st.cv); }
  }

  if (!STILL) {
    for (const art of ARTS) {
      const go = () => { const st = stains.find((s) => s.art === art); if (st) rewet(st); };
      art.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") go(); });
      art.addEventListener("click", (e) => { if (!e.target.closest("a, button, input, textarea, select")) go(); });
    }
  }

  // build once fonts have set the line breaks; rebuild if the width changes
  Promise.all([document.fonts ? document.fonts.ready : null, loadWeave()]).then(() => {
    setup();
    let w = runner.clientWidth, timer = 0;
    addEventListener("resize", () => {
      if (runner.clientWidth === w) return;
      clearTimeout(timer);
      timer = setTimeout(() => { w = runner.clientWidth; setup(); }, 250);
    });
  });
})();
