/**
 * Shift+B — aVWAP knots: where a fan of aVWAPs crosses itself.
 *
 * From the anchor (the candle under the mouse, or a ',' window's first
 * candle) one aVWAP starts at every candle. Two of them, from candles
 * c1 < c2, cross at bar j exactly when the VWAP of c1 … c2 − 1 equals the
 * VWAP of c2 … j: since c2, price has averaged straight back to the earlier
 * cohort's cost basis. A knot — many crossings at one price — is many
 * cohorts' cost bases being re-priced to the same level at once: a balance
 * where no cohort is ahead of another. It forms before price leaves it, so
 * it marks a level ahead of time, and price passing back through it shows as
 * a burst of heavy crossings.
 *
 * Each crossing is found the bar it happens (the fan kept sorted by value;
 * a bar's re-sort swaps exactly the pairs that crossed), placed where the
 * two lines meet between the bars, and weighted by the smaller of the two
 * stretches it matches — c1 … c2 − 1 and c2 … now — in typical bars' volume
 * (the last KNOT_VOL_N bars' average). Two young lines cross all the time
 * around price (the stretch since c2 is tiny), and so do two neighbouring old
 * ones (the stretch c1 … c2 − 1 is a bar or two); a crossing is deep only when
 * a substantial earlier stretch's cost basis met a substantial later one's.
 * A crossing is up when the younger line crosses above the older (the
 * recent cohort's cost basis now above the earlier one's), down otherwise.
 * Nothing uses later bars.
 *
 * Drawn:
 *  - clicks on the crossings (K.view) step: dots → links alone (KNOT_SEG_*:
 *    each aVWAP drawn over its own runs of deep crossings, from the run's
 *    first crossing to its last, the lines that make a cluster only where
 *    they make it; no dots) → lines (every linked aVWAP whole, faint, by
 *    its current slope, its links over it, the current bar's deepest
 *    crossings as small faded dots — the criss-crossing as it happens) → (first
 *    press only) the dots over every aVWAP of the fan in grey → dots;
 *  - 'knots' (the first press): every crossing as a dot where it happened,
 *    teal up, red down, bigger and stronger the deeper (full at
 *    KNOT_FULL_DEPTH) — knots show as bright clumps. (The per-candle
 *    crossings and the stack order are the aVWAP_knots indicator's pane —
 *    backend aVWAP_knots.py, in the indicator configs; the 'knots' candle mode
 *    reads them from here.)
 *  - 'combo' (the second press): the crossings, their links each teal or
 *    red by its own aVWAP's slope over the link (rising on most of its bars
 *    there, or falling) — no full lines — with, set up by chart.js, its
 *    own Ctrl+, heatmap in rejection vs acceptance with the developing view
 *    (_syncKnotHeat) and the liquidity vs volume candles (_knotComboTint).
 *  - 'levels' (out of the cycle, code kept): the knot levels at the pane's right
 *    edge, the crossings' weight by price over the whole span so far, up
 *    and down stacked, the strongest levels brightest.
 * A further press removes it.
 */
import { drawAvwapFan } from './avwap_density.js';

const KNOT_VOL_N      = 20;     // depth: the smaller matched stretch's volume ÷ this many bars' average volume
const KNOT_FULL_DEPTH = 25;     // a crossing fully strong (alpha, size) at this depth
const KNOT_ALPHA      = [0.22, 1];     // dot opacity shallow → full
const KNOT_DOT        = [1.5, 4];      // dot size (px, square side) shallow → full
const KNOT_CLICK_R    = 6;      // a click this close to a dot…
const KNOT_CLICK_MIN  = 0.25;   // …of at least this strength toggles the grey aVWAPs
const KNOT_UP_RGB     = '38,166,154';  // younger crossed above (teal)
const KNOT_DN_RGB     = '239,83,80';   // younger crossed below (red)
const KNOT_LVL_ATR    = 0.1;    // knot levels: price bins this many ATRs wide (the current bar's ATR)…
const KNOT_LVL_W      = 90;     // …the longest bar this many px, growing left from the pane's right edge
const KNOT_ATR_N      = 14;
const KNOT_CACHE_MAX   = 4;      // anchors kept
const KNOT_GREY       = 'rgba(150,150,150,0.16)';   // a click: every aVWAP of the fan in grey
const KNOT_GREY_MAX   = 150;
// The links: each aVWAP drawn over its own runs of crossings — only crossings
// at least KNOT_SEG_MIN deep count, and a run breaks after KNOT_SEG_GAP bars
// without one — from the run's first crossing to its last, never beyond;
// teal / red by the run's crossings (more up or down, by depth), stronger
// and wider the more depth it gathered (full at KNOT_SEG_FULL).
const KNOT_SEG_MIN    = 6;
const KNOT_SEG_GAP    = 3;
const KNOT_SEG_FULL   = 60;
const KNOT_SEG_ALPHA  = [0.05, 0.3];    // the links (both line views)
const KNOT_SEG_W      = [0.75, 1.5];
// The lines view: every aVWAP with links, drawn whole from its candle to the
// current bar (at most this many), faint, teal / red by its slope over the
// last KNOT_LIVE_SLOPE bars, its links over it; the current bar's deepest
// KNOT_LIVE_N crossings as small faded teal / red dots — the crossings
// happening now.
const KNOT_LIVE_MAX   = 400;
const KNOT_LIVE_ALPHA = 0.12;
const KNOT_LIVE_SLOPE = 3;
const KNOT_LIVE_N     = 8;
const KNOT_LIVE_DOT   = 2.5;
const KNOT_LIVE_DOT_ALPHA = 0.55;

export class KnotPrimitive {
  constructor(cm) {
    this._cm = cm;
    this._caches = new Map();   // anchor → its crossings (a Shift+B entry and the 'knots' candle mode can each have one)
    const renderer = { draw: target => this._draw(target) };
    this._views = [{ renderer: () => renderer, zOrder: () => 'top' }];
  }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._request = requestUpdate; }
  detached() { this._chart = this._series = this._request = null; }
  paneViews() { return this._views; }
  update() { this._request?.(); }

  /** The crossings of the fan from anchor a up to bar top, each bar's from
   * data up to it. Cached per anchor and extended bar by bar. */
  _knots(e, a, top) {
    let C = this._caches.get(a);
    if (!C || C.engine !== e || C.bars !== e._bars || C.done > top) {
      // order: the fan's candles sorted by value as of bar `done`; conc: Σ over pairs of ±1 (younger above older = +1)
      C = { a, engine: e, bars: e._bars, done: a, order: [a], conc: 0, pairs: 0, xs: [], per: new Map(), tau: new Map(), maxBar: 0 };
      this._caches.set(a, C);
      while (this._caches.size > KNOT_CACHE_MAX) this._caches.delete(this._caches.keys().next().value);
    }
    const cv = e._cumVol, cp = e._cumPV;
    const vol0 = c => (c > 0 ? cv[c - 1] : 0), pv0 = c => (c > 0 ? cp[c - 1] : 0);
    const val = (c, j) => { const w = cv[j] - vol0(c); return w > 0 ? (cp[j] - pv0(c)) / w : NaN; };
    for (let t = C.done + 1; t <= top; t++) {
      const vbar = t >= KNOT_VOL_N ? (cv[t] - cv[t - KNOT_VOL_N]) / KNOT_VOL_N : cv[t] / (t + 1);
      const O = C.order, now = new Map(), prev = new Map();
      for (const c of O) { now.set(c, val(c, t)); prev.set(c, val(c, t - 1)); }
      // Re-sort by the new values (insertion sort): each swap is a pair that crossed.
      let up = 0, dn = 0;
      for (let i = 1; i < O.length; i++) {
        const c = O[i], vc = now.get(c);
        let k = i - 1;
        while (k >= 0 && now.get(O[k]) > vc) {
          const o = O[k];   // o was below c at t − 1, now above: they crossed
          const young = Math.max(c, o), old = Math.min(c, o);
          const d0 = prev.get(young) - prev.get(old), d1 = now.get(young) - now.get(old);
          const f = d0 !== d1 ? d0 / (d0 - d1) : 0.5;
          const p0 = prev.get(young), p1 = now.get(young);
          const w = vbar > 0 ? Math.min(vol0(young) - vol0(old), cv[t] - vol0(young)) / vbar : 0, isUp = d1 > 0;
          C.xs.push({ x: t - 1 + f, p: p0 + f * (p1 - p0), w, up: isUp, o: old, y: young });
          if (isUp) up += w; else dn += w;
          C.conc += isUp ? 2 : -2;
          O[k + 1] = o;
          k--;
        }
        O[k + 1] = c;
      }
      // The line born at t joins (its value at t), the youngest: above the
      // ones below it (concordant), below the ones above it.
      const vt = val(t, t);
      let lo = 0, hi = O.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (now.get(O[m]) <= vt) lo = m + 1; else hi = m; }
      C.conc += lo - (O.length - lo);
      C.pairs += O.length;
      O.splice(lo, 0, t);
      if (up || dn) { C.per.set(t, { up, dn }); C.maxBar = Math.max(C.maxBar, up, dn); }
      C.tau.set(t, C.pairs ? C.conc / C.pairs : 0);
      C.maxAt = C.maxAt ?? new Map(); C.maxAt.set(t, C.maxBar);
      C.done = t;
    }
    return C;
  }

  /** The links (see KNOT_SEG_*) of crossings C up to bar top: runs
   * { c (the line's candle), x0, x1, up, dn (summed depth) }. Cached. */
  _segments(C, top) {
    const k = `${C.a}|${top}|${C.xs.length}`;
    if (C.segKey === k) return C.segs;
    const open = new Map(), segs = [];
    const add = (c, x, w, up) => {
      let r = open.get(c);
      if (r && x - r.x1 > KNOT_SEG_GAP) { segs.push(r); r = null; }
      if (!r) { r = { c, x0: x, x1: x, up: 0, dn: 0 }; open.set(c, r); }
      r.x1 = x;
      if (up) r.up += w; else r.dn += w;
    };
    for (const X of C.xs) {
      if (X.x > top) break;
      if (X.w < KNOT_SEG_MIN) continue;
      add(X.o, X.x, X.w, X.up); add(X.y, X.x, X.w, X.up);
    }
    for (const r of open.values()) segs.push(r);
    segs.sort((p, q) => (p.up + p.dn) - (q.up + q.dn));   // weakest first: the strongest drawn on top
    C.segKey = k; C.segs = segs;
    return segs;
  }

  _draw(target) {
    this._geos = [];
    const e = this._cm._engine, list = this._cm._knotList ?? [];
    if (!e || !this._chart || !this._series || !e._cumVol) return;
    for (const K of list) this._drawOne(target, e, K);
  }

  /** The entry id whose crossings (a visible dot within KNOT_CLICK_R px) or
   * knot levels are at chart-local (x, y) as last drawn (a click there
   * toggles its grey aVWAPs), or null. */
  hitTest(x, y) {
    for (const g of [...(this._geos ?? [])].reverse()) {
      if (g.lv && x >= g.lv.x0 && x <= g.lv.x1 && y >= g.lv.y0 && y <= g.lv.y1) return g.id;
      const D = g.dots, r2 = KNOT_CLICK_R * KNOT_CLICK_R;
      for (let i = 0; i < D.length; i += 2) if ((D[i] - x) ** 2 + (D[i + 1] - y) ** 2 <= r2) return g.id;
    }
    return null;
  }

  _drawOne(target, e, K) {
    const C = this._knots(e, K.a, K.top);
    const ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    const from = Math.max(K.a, Math.floor(range.from) - 1), to = Math.min(K.top, Math.ceil(range.to) + 1);
    const S = this._series;
    const strength = w => Math.min(1, w / KNOT_FULL_DEPTH);
    const rgb = up => (up ? KNOT_UP_RGB : KNOT_DN_RGB);
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.save();
      // Click views (K.view): 0 dots; 1 links alone; 2 the linked aVWAPs whole
      // with their links, live crossings ringed; 3 (first press) dots over the
      // fan in grey.
      const V = K.view | 0;
      if (K.step !== 'combo' && V === 3) drawAvwapFan(ctx, this._chart, S, e, K.top, [{ from: K.a }], undefined, { styleOf: () => KNOT_GREY, maxLines: KNOT_GREY_MAX });
      // The links: each aVWAP over its own runs of crossings, under the dots.
      const cv = e._cumVol, cp = e._cumPV;
      const lineY = (c, x) => {   // the line's value at fractional bar x (interpolated)
        const j = Math.floor(x), f = x - j, v0 = c > 0 ? cv[c - 1] : 0, q0 = c > 0 ? cp[c - 1] : 0;
        const at = i => (cp[i] - q0) / (cv[i] - v0);
        const v = f > 0 && j + 1 <= K.top ? at(j) + f * (at(j + 1) - at(j)) : at(j);
        return S.priceToCoordinate(v);
      };
      const xAt = x => { const j = Math.floor(x), a0 = ts.logicalToCoordinate(j), a1 = ts.logicalToCoordinate(j + 1);
        return a0 == null ? null : a1 == null ? a0 : a0 + (a1 - a0) * (x - j); };
      ctx.lineCap = 'round';
      // The combo step colors each link by its line's own slope over the
      // link (rising on most of its bars there, or falling — the net change
      // for a link under 2 bars); the first by its crossings' direction.
      const slopeUp = r => {
        let ups = 0, n = 0, prev = null;
        for (let j = Math.floor(r.x0); j <= Math.ceil(r.x1) && j <= K.top; j++) {
          const v0 = r.c > 0 ? cv[r.c - 1] : 0, w = cv[j] - v0;
          if (!(w > 0)) continue;
          const v = (cp[j] - (r.c > 0 ? cp[r.c - 1] : 0)) / w;
          if (prev != null && v !== prev) { if (v > prev) ups++; n++; }
          prev = v;
        }
        return n ? ups * 2 >= n : true;
      };
      if (V === 2) {
        const linked = new Set(this._segments(C, K.top).map(r => r.c));
        const val = (c, j) => { const w = cv[j] - (c > 0 ? cv[c - 1] : 0); return w > 0 ? (cp[j] - (c > 0 ? cp[c - 1] : 0)) / w : null; };
        const j0 = Math.max(K.a, K.top - KNOT_LIVE_SLOPE);
        drawAvwapFan(ctx, this._chart, S, e, K.top, [{ from: K.a, hide: (end, c) => !linked.has(c) }], undefined, {
          maxLines: KNOT_LIVE_MAX,
          styleOf: (end, c) => { const a = val(c, Math.max(c, j0)), b = val(c, K.top);
            return `rgba(${a == null || b == null || b >= a ? KNOT_UP_RGB : KNOT_DN_RGB},${KNOT_LIVE_ALPHA})`; },
        });
      }
      for (const r of V === 1 || V === 2 ? this._segments(C, K.top) : []) {
        if (r.x1 < from - 1 || r.x0 > to + 1) continue;
        const f = Math.min(1, (r.up + r.dn) / KNOT_SEG_FULL);
        const up = K.step === 'combo' ? (r.slopeUp ??= slopeUp(r)) : r.up >= r.dn;
        ctx.strokeStyle = `rgba(${up ? KNOT_UP_RGB : KNOT_DN_RGB},${(KNOT_SEG_ALPHA[0] + (KNOT_SEG_ALPHA[1] - KNOT_SEG_ALPHA[0]) * f).toFixed(3)})`;
        ctx.lineWidth = KNOT_SEG_W[0] + (KNOT_SEG_W[1] - KNOT_SEG_W[0]) * f;
        ctx.beginPath();
        const pts = [r.x0];
        for (let j = Math.floor(r.x0) + 1; j < r.x1; j++) pts.push(j);
        if (r.x1 > r.x0) pts.push(r.x1);
        let started = false;
        for (const x of pts) {
          const px = xAt(x), py = lineY(r.c, x);
          if (px == null || py == null) continue;
          if (started) ctx.lineTo(px, py); else { ctx.moveTo(px, py); started = true; }
        }
        if (pts.length === 1 && started) { const px = xAt(r.x0), py = lineY(r.c, r.x0); ctx.lineTo(px + 0.01, py); }
        ctx.stroke();
      }
      // The crossings, shallowest first so the deep ones sit on top.
      const shown = C.xs.filter(c => c.x >= from - 1 && c.x <= to && c.x <= K.top).sort((p, q) => p.w - q.w);
      const dots = [];   // drawn positions, for the click
      // The lines view's live dots: the current bar's deepest crossings.
      const live = new Set(V === 2 ? C.xs.filter(c => c.x > K.top - 1 && c.x <= K.top && c.w >= KNOT_SEG_MIN)
        .sort((p, q) => q.w - p.w).slice(0, KNOT_LIVE_N) : []);
      for (const c of shown) {
        const x = ts.logicalToCoordinate(Math.floor(c.x)), x2 = ts.logicalToCoordinate(Math.floor(c.x) + 1), y = S.priceToCoordinate(c.p);
        if (x == null || y == null) continue;
        const px = x2 != null ? x + (x2 - x) * (c.x - Math.floor(c.x)) : x;
        const f = strength(c.w), s = KNOT_DOT[0] + (KNOT_DOT[1] - KNOT_DOT[0]) * f;
        if (V === 0 || V === 3) {
          ctx.fillStyle = `rgba(${rgb(c.up)},${(KNOT_ALPHA[0] + (KNOT_ALPHA[1] - KNOT_ALPHA[0]) * f).toFixed(3)})`;
          ctx.fillRect(px - s / 2, y - s / 2, s, s);
        } else if (V === 2 && live.has(c)) {
          ctx.fillStyle = `rgba(${rgb(c.up)},${KNOT_LIVE_DOT_ALPHA})`;
          ctx.fillRect(px - KNOT_LIVE_DOT / 2, y - KNOT_LIVE_DOT / 2, KNOT_LIVE_DOT, KNOT_LIVE_DOT);
        }
        if (f >= KNOT_CLICK_MIN) dots.push(px, y);
      }
      // Knot levels (the second press): crossings' weight by price over the
      // whole span up to the current bar, right of the current candle.
      let lv = null;
      if (K.step === 'levels') {   // (out of the cycle — the combo step replaced it; code kept)
        const atr = e._getAtr(KNOT_ATR_N)[K.top], bw = atr > 0 ? atr * KNOT_LVL_ATR : 0;
        const xr = ts.width() - 2;
        if (bw > 0) {
          const bins = new Map();
          let m = 0;
          for (const c of C.xs) {
            if (c.x > K.top) continue;
            const b = Math.floor(c.p / bw), B = bins.get(b) ?? { up: 0, dn: 0 };
            if (c.up) B.up += c.w; else B.dn += c.w;
            bins.set(b, B); m = Math.max(m, B.up + B.dn);
          }
          let y0 = Infinity, y1 = -Infinity;
          for (const [b, B] of bins) {
            const ya = S.priceToCoordinate((b + 1) * bw), yb = S.priceToCoordinate(b * bw);
            if (ya == null || yb == null) continue;
            const tot = B.up + B.dn, len = tot / m * KNOT_LVL_W, al = (0.25 + 0.75 * tot / m).toFixed(3);
            const h = Math.max(1, Math.abs(yb - ya) - 0.5), yt = Math.min(ya, yb);
            const lu = len * B.up / tot;
            ctx.fillStyle = `rgba(${KNOT_UP_RGB},${al})`; ctx.fillRect(xr - len, yt, lu, h);
            ctx.fillStyle = `rgba(${KNOT_DN_RGB},${al})`; ctx.fillRect(xr - len + lu, yt, len - lu, h);
            y0 = Math.min(y0, yt); y1 = Math.max(y1, yt + h);
          }
          if (y1 > y0) lv = { x0: xr - KNOT_LVL_W, x1: xr, y0, y1 };
        }
      }
      this._geos.push({ id: K.id, dots, lv });
      ctx.restore();
    });
  }
}
