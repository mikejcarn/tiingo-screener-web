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
 *    press only) the dots over every aVWAP of the fan in grey → dots; in
 *    the cycle, after the dots, the new beginnings (K.view 4: the dots with
 *    each row's first crossing in neon green / magenta, KNOT_FIRST_*) and,
 *    after the links, the links' new beginnings (K.view 5: each link's start);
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
 *  - 'gold' (the third press): the crossings over Shift+D's ratio-map gold
 *    from the same anchor (avwap_zones.js drawGoldFill) — the levels where
 *    the aVWAPs are heavier than average, as of each candle — with the
 *    first press's click views; its lines (links, the whole lines) colored
 *    piece by piece teal where rising, red where falling (two colors, no
 *    grades), the anchor's own aVWAP — the default line — drawn over it
 *    all, likewise, and each gold run teal / red by whether its heavy
 *    aVWAPs are rising or falling (drawGoldFill's rgbOf). (angleColor and
 *    KNOT_ANG_* stay for the shared helpers Shift+D's pinch step uses.)
 *  - 'levels' (out of the cycle, code kept): the knot levels at the pane's right
 *    edge, the crossings' weight by price over the whole span so far, up
 *    and down stacked, the strongest levels brightest.
 * A further press removes it.
 */
import { drawAvwapFan } from './avwap_density.js';

/** Draw the aVWAP from candle c, from max(c, from) to bar to (≤ top), on
 * ctx (media space), each bar's piece colored by its angle (angleColor of
 * its step in ATR(14) as of that bar; or colorOf, slope → { rgb, k }): alpha
 * × the angle's factor, width w. */
export function strokeAngledAvwap(ctx, chart, series, e, c, from, to, alpha, w, colorOf = angleColor) {
  const ts = chart.timeScale(), cv = e._cumVol, cp = e._cumPV, atrA = e._getAtr(14);
  const v0 = c > 0 ? cv[c - 1] : 0, q0 = c > 0 ? cp[c - 1] : 0;
  const paths = new Map();
  let pa = null;
  for (let j = Math.max(c, from); j <= to; j++) {
    const w0 = cv[j] - v0, x = ts.logicalToCoordinate(j);
    const v = w0 > 0 ? (cp[j] - q0) / w0 : null, y = v != null ? series.priceToCoordinate(v) : null;
    if (x == null || y == null) { pa = null; continue; }
    if (pa) {
      const g = colorOf(atrA[j] > 0 ? (v - pa.v) / atrA[j] : 0);
      const key = `rgba(${g.rgb},${(alpha * g.k).toFixed(3)})`;
      const P = paths.get(key) ?? paths.set(key, new Path2D()).get(key);
      P.moveTo(pa.x, pa.y); P.lineTo(x, y);
    }
    pa = { v, x, y };
  }
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  for (const [st, P] of paths) { ctx.strokeStyle = st; ctx.stroke(P); }
}

const KNOT_VOL_N      = 20;     // depth: the smaller matched stretch's volume ÷ this many bars' average volume
// The minimal click view (K.view 6): the crossings merged into cells — per
// bar, KNOT_MIN_ATR × ATR tall in price — one round dot each at the cell's
// depth-weighted price, sized and strengthened by its summed depth (full
// at KNOT_MIN_FULL), teal / red by which direction outweighs. A fraction of
// the marks, the same knots.
const KNOT_MIN_ATR  = 0.25;
const KNOT_MIN_FULL = 60;
const KNOT_MIN_DOT  = [2, 6];   // diameter (px), light → full
const KNOT_RING_W    = 1;     // the ring view (K.view 8): outline width (px)
const KNOT_RING_GROW = 0.75;  // … and how much bigger than the dot (px, radius)
const KNOT_MONO_RGB  = '200,200,200';   // the mono views (K.view 10–12): one grey, shape tells the direction
const KNOT_TRI_K     = 1.35;   // … triangle half-width as a multiple of the dot's radius
// The contests view (K.view 16): the teal / red half circles, with each
// teal cell lying right next to a red one — same bar or the bar before,
// within KNOT_CONTEST_ATR × ATR in price — drawn as filled circles instead.
const KNOT_CONTEST_ATR = 0.5;
const KNOT_Q = 12;              // dots drawn in this many strength steps (batched; was continuous)
const KNOT_FULL_DEPTH = 25;     // a crossing fully strong (alpha, size) at this depth
const KNOT_ALPHA      = [0.22, 1];     // dot opacity shallow → full
const KNOT_DOT        = [1.5, 4];      // dot size (px, diameter) shallow → full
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
// The new-beginnings click view (K.view 4): the dots, with the first
// crossing of each row (a line's run of deep crossings, as the links draw
// it) colored neon green (up) / magenta (down) instead of teal / red — same
// dot — so where a line starts taking part shows from its first print.
// K.view 5 does the same for the links alone: each link's first stretch.
// Only earlier bars are read.
const KNOT_FIRST_UP = '57,255,20';   // neon green
const KNOT_FIRST_DN = '255,0,200';   // magenta
const KNOT_FIRST_LINK_ALPHA = 0.75;  // a link's start, over the faint link
const KNOT_FIRST_LINK_W = 1.5;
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
// The gold step: lines (and the gold itself) colored by their angle — each
// bar's step in ATR (as of that bar): rising grey → teal → neon aqua,
// falling grey → red → magenta, grey under KNOT_ANG_FLAT, the far end at
// KNOT_ANG_FULL, in KNOT_ANG_STEPS steps; and the anchor's own aVWAP, the
// default line, drawn over it all.
const KNOT_ANG_FLAT   = 0.01;
const KNOT_ANG_FULL   = 0.12;
const KNOT_ANG_STEPS  = 6;
const KNOT_ANG_GREY   = [150, 150, 150];
const KNOT_ANG_UP     = [[38, 166, 154], [0, 255, 210]];    // teal → neon aqua
const KNOT_ANG_DN     = [[239, 83, 80], [255, 0, 200]];     // red → magenta
const KNOT_ANG_K      = [0.55, 1];   // alpha × this, flat → steepest

// The heavy-aVWAP clouds (the gold tinted by its aVWAPs' angle) on their own
// scale — those aVWAPs are old and slow, a typical step ~0.03 ATR — and in
// three clear classes: bearish red → magenta, ranging grey (under
// KNOT_ZONE_FLAT either way), bullish teal → neon, no blend between them.
const KNOT_ZONE_FLAT  = 0.008;
const KNOT_ZONE_FULL  = 0.05;
const KNOT_ZONE_STEPS = 3;
const KNOT_ZONE_GREY  = [160, 160, 160];

/** A heavy-aVWAP cloud's slope in ATR per bar → its 'r,g,b' (see KNOT_ZONE_*). */
export function zoneAngleRgb(sl) {
  const m = Math.abs(sl);
  if (!(m >= KNOT_ZONE_FLAT)) return KNOT_ZONE_GREY.join(',');
  const u = (Math.max(1, Math.round(Math.min(1, (m - KNOT_ZONE_FLAT) / (KNOT_ZONE_FULL - KNOT_ZONE_FLAT)) * KNOT_ZONE_STEPS)) - 1) / Math.max(1, KNOT_ZONE_STEPS - 1);
  const [base, far] = sl > 0 ? KNOT_ANG_UP : KNOT_ANG_DN;
  return base.map((v, i) => Math.round(v + (far[i] - v) * u)).join(',');
}

/** A slope in ATR per bar → { rgb, k }: its color on the angle ramp (see
 * KNOT_ANG_*) and an alpha factor. */
export function angleColor(sl) {
  const m = Math.abs(sl);
  if (!(m >= KNOT_ANG_FLAT)) return { rgb: KNOT_ANG_GREY.join(','), k: KNOT_ANG_K[0] };
  const u = Math.max(1, Math.round(Math.min(1, (m - KNOT_ANG_FLAT) / (KNOT_ANG_FULL - KNOT_ANG_FLAT)) * KNOT_ANG_STEPS)) / KNOT_ANG_STEPS;
  const [base, far] = sl > 0 ? KNOT_ANG_UP : KNOT_ANG_DN;
  const [p, q, t] = u <= 0.5 ? [KNOT_ANG_GREY, base, u / 0.5] : [base, far, (u - 0.5) / 0.5];
  return { rgb: p.map((v, i) => Math.round(v + (q[i] - v) * t)).join(','), k: KNOT_ANG_K[0] + (KNOT_ANG_K[1] - KNOT_ANG_K[0]) * u };
}
const KNOT_BASE_W     = 2.5;
const KNOT_BASE_ALPHA = 0.95;

export class KnotPrimitive {
  constructor(cm) {
    this._cm = cm;
    this._bmp = new Map();      // entry id → its cached bitmap ({ k, cv, geo })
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
    C.st = C.st ?? [];
    for (let t = C.done + 1; t <= top; t++) {
      C.st[t - a] = C.xs.length;   // where bar t's crossings start (they lie in [t − 1, t])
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
  /** The minimal view's cells (see KNOT_MIN_*): bar → [{ p, w, net }],
   * built incrementally as crossings are added. */
  _cells(C, e) {
    if (!C.cells || C.cellsEngine !== e) { C.cells = new Map(); C.cellsN = 0; C.cellsEngine = e; }
    const atr = e._getAtr(KNOT_ATR_N);
    for (let k = C.cellsN; k < C.xs.length; k++) {
      const X = C.xs[k], t = Math.ceil(X.x), bw = (atr[t] || 0) * KNOT_MIN_ATR;
      if (!(bw > 0)) continue;
      const b = Math.floor(X.p / bw);
      let M = C.cells.get(t);
      if (!M) C.cells.set(t, M = new Map());
      const c = M.get(b) ?? { pw: 0, w: 0, net: 0, x: 0 };
      c.pw += X.p * X.w; c.w += X.w; c.net += X.up ? X.w : -X.w; c.x += X.x * X.w;
      M.set(b, c);
    }
    C.cellsN = C.xs.length;
    return C.cells;
  }

  _segments(C, top) {
    const k = `${C.a}|${top}|${C.xs.length}`;
    if (C.segKey === k) return C.segs;
    const open = new Map(), segs = [];
    C.firsts = new Set();   // the crossings that open a row
    let X;
    const add = (c, x, w, up) => {
      let r = open.get(c);
      if (r && x - r.x1 > KNOT_SEG_GAP) { segs.push(r); r = null; }
      if (!r) { r = { c, x0: x, x1: x, up: 0, dn: 0, firstUp: up }; open.set(c, r); C.firsts.add(X); }
      r.x1 = x;
      if (up) r.up += w; else r.dn += w;
    };
    for (X of C.xs) {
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
    for (const id of [...this._bmp.keys()]) if (!list.some(K => K.id === id)) this._bmp.delete(id);   // drop removed entries' bitmaps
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
    // The picture is cached as a bitmap and only redrawn when something it
    // shows changes (the bars, the view, the visible range, the scales, the
    // size) — a crosshair move just copies it back.
    const key = [K.id, K.a, K.top, K.step, K.view | 0, from, to, C.xs.length,
      ts.logicalToCoordinate(from), ts.logicalToCoordinate(to), S.priceToCoordinate(100), S.priceToCoordinate(200)].join('|');
    const body = (ctx, mediaSize) => {
      ctx.save();
      // Click views (K.view): 0 dots; 1 links alone; 2 the linked aVWAPs whole
      // with their links, live crossings ringed; 3 (first press) dots over the
      // fan in grey.
      const V = K.view | 0;
      // The gold step: Shift+D's ratio-map gold under it all.
      // Each gold run teal where its heavy aVWAPs are rising at that candle,
      // red where falling — two colors, no grades.
      if (K.step === 'gold') this._cm._zoneMapPrim?.drawGoldFill(ctx, e, K.a, K.top, sl => (sl >= 0 ? KNOT_UP_RGB : KNOT_DN_RGB));
      if ((K.step !== 'combo' && V === 3) || V === 7) drawAvwapFan(ctx, this._chart, S, e, K.top, [{ from: K.a }], undefined, { styleOf: () => KNOT_GREY, maxLines: KNOT_GREY_MAX });
      // The links: each aVWAP over its own runs of crossings, under the dots.
      const cv = e._cumVol, cp = e._cumPV;
      const valAt = (c, x) => {   // the line's value at fractional bar x (interpolated)
        const j = Math.floor(x), f = x - j, v0 = c > 0 ? cv[c - 1] : 0, q0 = c > 0 ? cp[c - 1] : 0;
        const at = i => (cv[i] - v0 > 0 ? (cp[i] - q0) / (cv[i] - v0) : null);
        const a0 = at(j);
        if (a0 == null) return null;
        const a1 = f > 0 && j + 1 <= K.top ? at(j + 1) : null;
        return a1 != null ? a0 + f * (a1 - a0) : a0;
      };
      const lineY = (c, x) => { const v = valAt(c, x); return v == null ? null : S.priceToCoordinate(v); };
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
      // The gold step's angle coloring: an rgb and a strength factor for a
      // step of ds price over dx bars at bar j.
      const angled = K.step === 'gold';
      const angle = ds => ({ rgb: ds >= 0 ? KNOT_UP_RGB : KNOT_DN_RGB, k: 1 });   // two colors: rising teal, falling red
      // Stroke line c through fractional bars xs, each piece by its angle,
      // batched by style: alpha × the angle's factor, width w.
      const strokeAngled = (c, xs, alpha, w) => {
        const paths = new Map();
        let pa = null;
        for (const x of xs) {
          const px = xAt(x), py = lineY(c, x), pv = valAt(c, x);
          if (px == null || py == null || pv == null) { pa = null; continue; }
          if (pa) {
            const g = angle(pv - pa.v, x - pa.x, Math.ceil(x));
            const key = `rgba(${g.rgb},${(alpha * g.k).toFixed(3)})`;
            const P = paths.get(key) ?? paths.set(key, new Path2D()).get(key);
            P.moveTo(pa.px, pa.py); P.lineTo(px, py);
          }
          pa = { x, v: pv, px, py };
        }
        ctx.lineWidth = w;
        for (const [st, P] of paths) { ctx.strokeStyle = st; ctx.stroke(P); }
      };
      if (V === 2 && angled) {
        // The lines view, angled: each linked aVWAP whole, piece by piece.
        const linked = [...new Set(this._segments(C, K.top).map(r => r.c))].sort((p, q) => p - q);
        const pick = linked.length > KNOT_LIVE_MAX ? Array.from({ length: KNOT_LIVE_MAX }, (_, k) => linked[Math.round(k * (linked.length - 1) / (KNOT_LIVE_MAX - 1))]) : linked;
        for (const c of pick) {
          const xs = [];
          for (let j = Math.max(c, from); j <= to; j++) xs.push(j);
          if (xs.length > 1) strokeAngled(c, xs, KNOT_LIVE_ALPHA / KNOT_ANG_K[1], 1);
        }
      } else if (V === 2) {
        const linked = new Set(this._segments(C, K.top).map(r => r.c));
        const val = (c, j) => { const w = cv[j] - (c > 0 ? cv[c - 1] : 0); return w > 0 ? (cp[j] - (c > 0 ? cp[c - 1] : 0)) / w : null; };
        const j0 = Math.max(K.a, K.top - KNOT_LIVE_SLOPE);
        drawAvwapFan(ctx, this._chart, S, e, K.top, [{ from: K.a, hide: (end, c) => !linked.has(c) }], undefined, {
          maxLines: KNOT_LIVE_MAX,
          styleOf: (end, c) => { const a = val(c, Math.max(c, j0)), b = val(c, K.top);
            return `rgba(${a == null || b == null || b >= a ? KNOT_UP_RGB : KNOT_DN_RGB},${KNOT_LIVE_ALPHA})`; },
        });
      }
      // The links' new beginnings (K.view 5): each link's start — its row's
      // first crossing to the next bar — in neon green / magenta over it.
      const firstStretch = r => {
        if (V !== 5) return;
        const x1 = Math.min(r.x1, Math.floor(r.x0) + 1);
        const p0x = xAt(r.x0), p0y = lineY(r.c, r.x0), p1x = xAt(x1), p1y = lineY(r.c, x1);
        if (p0x == null || p0y == null || p1x == null || p1y == null) return;
        ctx.save();
        ctx.strokeStyle = `rgba(${r.firstUp ? KNOT_FIRST_UP : KNOT_FIRST_DN},${KNOT_FIRST_LINK_ALPHA})`;
        ctx.lineWidth = Math.max(ctx.lineWidth, KNOT_FIRST_LINK_W);
        ctx.beginPath(); ctx.moveTo(p0x, p0y); ctx.lineTo(x1 > r.x0 ? p1x : p0x + 0.01, p1y); ctx.stroke();
        ctx.restore();
      };
      for (const r of V === 1 || V === 2 || V === 5 ? this._segments(C, K.top) : []) {
        if (r.x1 < from - 1 || r.x0 > to + 1) continue;
        const f = Math.min(1, (r.up + r.dn) / KNOT_SEG_FULL);
        if (angled) {   // the gold step: each piece of the link by its angle
          const pts = [r.x0];
          for (let j = Math.floor(r.x0) + 1; j < r.x1; j++) pts.push(j);
          if (r.x1 > r.x0) pts.push(r.x1);
          if (pts.length > 1) strokeAngled(r.c, pts, (KNOT_SEG_ALPHA[0] + (KNOT_SEG_ALPHA[1] - KNOT_SEG_ALPHA[0]) * f) / KNOT_ANG_K[1], KNOT_SEG_W[0] + (KNOT_SEG_W[1] - KNOT_SEG_W[0]) * f);
          firstStretch(r);
          continue;
        }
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
        firstStretch(r);
      }
      const dots = [];   // drawn positions, for the click
      // The minimal view: one dot per cell, batched by color and step.
      if (V >= 6) {   // (7: over the grey fan; 8: as hollow rings; 10: one grey, chevrons ˄ up / ˅ down; 11: one grey, slashes ╱ up / ╲ down; 12: one grey, half circles ∪ up / ∩ down — open toward the direction; 13–15: chevrons / half circles / slashes in teal / red)
        const SH = { 13: 10, 14: 12, 15: 11, 16: 12 }[V] ?? V;   // the shape drawn (16: the half circles, contests lit)
        const cells = this._cells(C, e);
        const yA = S.priceToCoordinate(100), yB = S.priceToCoordinate(200);
        const lin = (S.priceScale?.().options?.().mode ?? 0) === 0 && yA != null && yB != null;
        const yM = lin ? (k => yA + (k - 100) * (yB - yA) / 100) : (k => S.priceToCoordinate(k));
        const mb = [[], []].map(() => Array.from({ length: KNOT_Q + 1 }, () => []));
        const hot = [[], []].map(() => Array.from({ length: KNOT_Q + 1 }, () => []));   // view 16: the contested cells
        const rows = new Map();   // view 16: bar → its cells { px, y, q, ci, p }
        for (let t = Math.max(K.a + 1, from); t <= Math.min(to, K.top); t++) {
          const M = cells.get(t), x0 = ts.logicalToCoordinate(t - 1), x1 = ts.logicalToCoordinate(t);
          if (!M || x0 == null || x1 == null) continue;
          for (const c of M.values()) {
            const y = yM(c.pw / c.w), px = x0 + (x1 - x0) * (c.x / c.w - (t - 1));
            if (y == null) continue;
            const q = Math.round(Math.min(1, c.w / KNOT_MIN_FULL) * KNOT_Q);
            if (V === 16) { if (!rows.has(t)) rows.set(t, []); rows.get(t).push({ px, y, q, ci: c.net >= 0 ? 0 : 1, p: c.pw / c.w }); }
            else mb[c.net >= 0 ? 0 : 1][q].push(px, y);
            if (q / KNOT_Q >= KNOT_CLICK_MIN) dots.push(px, y);
          }
        }
        // View 16 — contests: a teal and a red cell right next to each other
        // (same bar or the bar before, within KNOT_CONTEST_ATR × ATR in price)
        // — up and down hand-offs meeting at one spot. Only this bar and the
        // one before, so nothing looks ahead. Those drawn as filled teal /
        // red circles; every other mark a half circle as usual.
        if (V === 16) {
          const atr = e._getAtr(KNOT_ATR_N);
          for (const [t, R] of rows) {
            const near = (atr[t] || 0) * KNOT_CONTEST_ATR, P = rows.get(t - 1) ?? [];
            for (let k = 0; k < R.length; k++) {
              const a = R[k];
              for (const b of [...R.slice(k + 1), ...P]) {
                if (a.ci === b.ci || Math.abs(a.p - b.p) > near) continue;
                a.hot = b.hot = true;
              }
            }
          }
          for (const R of rows.values()) for (const a of R) (a.hot ? hot : mb)[a.ci][a.q].push(a.px, a.y);
        }
        const pass = (B, aK, rK, lw, cols = null, disc = false) => { for (let q = 0; q <= KNOT_Q; q++) for (let ci = 0; ci < 2; ci++) {
          const A = B[ci][q];
          if (!A.length) continue;
          const f = q / KNOT_Q, r = rK * (KNOT_MIN_DOT[0] + (KNOT_MIN_DOT[1] - KNOT_MIN_DOT[0]) * f) / 2;
          const col = `rgba(${cols ? cols[ci] : V >= 10 && V <= 12 ? KNOT_MONO_RGB : ci ? KNOT_DN_RGB : KNOT_UP_RGB},${(aK < 0 ? -aK : aK * (KNOT_ALPHA[0] + (KNOT_ALPHA[1] - KNOT_ALPHA[0]) * f)).toFixed(3)})`;   // (aK < 0: that strength, fixed)
          ctx.fillStyle = col; ctx.strokeStyle = col; ctx.lineWidth = lw;
          ctx.beginPath();
          const rr = V === 8 ? Math.max(1, r + KNOT_RING_GROW) : r;   // rings a touch bigger, so the candle shows through
          if (disc) {   // filled circles (the contests)
            const h = r * KNOT_TRI_K * 0.8;
            for (let k = 0; k < A.length; k += 2) { ctx.moveTo(A[k] + h, A[k + 1]); ctx.arc(A[k], A[k + 1], h, 0, Math.PI * 2); }
          } else if (SH === 12) {   // half circles, opening toward the direction: ∪ up, ∩ down
            const h = r * KNOT_TRI_K;
            for (let k = 0; k < A.length; k += 2) {
              const x = A[k], y = A[k + 1] + (ci ? h * 0.5 : -h * 0.5);
              ctx.moveTo(x + h, y);
              if (ci) ctx.arc(x, y, h, 0, Math.PI, true); else ctx.arc(x, y, h, 0, Math.PI);
            }
          } else if (SH === 11) {   // slashes: ╱ (bottom-left → top-right) up, ╲ down
            const h = r * KNOT_TRI_K * 0.8, d = ci ? -1 : 1;
            for (let k = 0; k < A.length; k += 2) {
              const x = A[k], y = A[k + 1];
              ctx.moveTo(x - h, y + d * h); ctx.lineTo(x + h, y - d * h);
            }
          } else if (SH === 10) {   // chevrons: ˄ up, ˅ down (open strokes)
            const h = r * KNOT_TRI_K, d = ci ? -1 : 1;
            for (let k = 0; k < A.length; k += 2) {
              const x = A[k], y = A[k + 1];
              ctx.moveTo(x - h, y + d * h * 0.5); ctx.lineTo(x, y - d * h * 0.5); ctx.lineTo(x + h, y + d * h * 0.5);
            }
          } else for (let k = 0; k < A.length; k += 2) { ctx.moveTo(A[k] + rr, A[k + 1]); ctx.arc(A[k], A[k + 1], rr, 0, Math.PI * 2); }
          if (V >= 8 && !disc) { ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke(); } else ctx.fill();
        } };
        if (V === 16) {   // the contested marks as filled teal / red circles, the rest half circles as usual
          pass(mb, 1, 1, KNOT_RING_W);
          pass(hot, 1, 1, KNOT_RING_W, null, true);
        } else pass(mb, 1, 1, KNOT_RING_W);
      }
      // The crossings in view (by the per-bar index), batched by color and
      // strength step and drawn weakest step first, so the deep ones sit on
      // top — one fill per batch instead of one per dot.
      const i0 = from > K.a ? (C.st[from - K.a] ?? 0) : 0, i1 = to + 1 - K.a < C.st.length ? C.st[to + 1 - K.a] : C.xs.length;
      const shown = V >= 6 ? [] : C.xs.slice(i0, i1);
      const COLS = [KNOT_UP_RGB, KNOT_DN_RGB, KNOT_FIRST_UP, KNOT_FIRST_DN];
      const batches = Array.from({ length: COLS.length * (KNOT_Q + 1) }, () => []);   // [color × step] → x, y, size, …
      const xb = new Map();        // bar → its x (logicalToCoordinate), once per bar
      const firsts = (this._segments(C, K.top), C.firsts);
      // The lines view's live dots: the current bar's deepest crossings.
      const live = new Set(V === 2 ? C.xs.filter(c => c.x > K.top - 1 && c.x <= K.top && c.w >= KNOT_SEG_MIN)
        .sort((p, q) => q.w - p.w).slice(0, KNOT_LIVE_N) : []);
      const xOf = j => { if (!xb.has(j)) xb.set(j, ts.logicalToCoordinate(j)); return xb.get(j); };
      // Price → y: on a normal (linear) price scale a straight line through
      // two reference prices (one library call per dot was most of the cost);
      // otherwise the library's own mapping.
      const ya = S.priceToCoordinate(100), yb2 = S.priceToCoordinate(200);
      const linear = (S.priceScale?.().options?.().mode ?? 0) === 0 && ya != null && yb2 != null;
      const yOf = linear ? (k => ya + (k - 100) * (yb2 - ya) / 100) : (k => S.priceToCoordinate(k));
      for (const c of shown) {
        if (c.x > K.top) continue;
        const j = Math.floor(c.x), x = xOf(j), x2 = xOf(j + 1), y = yOf(c.p);
        if (x == null || y == null) continue;
        const px = x2 != null ? x + (x2 - x) * (c.x - j) : x;
        const f = strength(c.w);
        if (V === 0 || V === 3 || V === 4) {
          const q = Math.round(f * KNOT_Q), fq = q / KNOT_Q, s = KNOT_DOT[0] + (KNOT_DOT[1] - KNOT_DOT[0]) * fq;
          const ci = (V === 4 && firsts.has(c) ? 2 : 0) + (c.up ? 0 : 1);
          batches[ci * (KNOT_Q + 1) + q].push(px - s / 2, y - s / 2, s);
        } else if (V === 2 && live.has(c)) {
          ctx.fillStyle = `rgba(${rgb(c.up)},${KNOT_LIVE_DOT_ALPHA})`;
          ctx.beginPath(); ctx.arc(px, y, KNOT_LIVE_DOT / 2, 0, Math.PI * 2); ctx.fill();
        }
        if (f >= KNOT_CLICK_MIN) dots.push(px, y);
      }
      for (let q = 0; q <= KNOT_Q; q++) {   // weakest step first
        for (let ci = 0; ci < COLS.length; ci++) {
          const A = batches[ci * (KNOT_Q + 1) + q];
          if (!A.length) continue;
          ctx.fillStyle = `rgba(${COLS[ci]},${(KNOT_ALPHA[0] + (KNOT_ALPHA[1] - KNOT_ALPHA[0]) * q / KNOT_Q).toFixed(3)})`;
          ctx.beginPath();   // round dots, one path per batch
          for (let k = 0; k < A.length; k += 3) { const r = A[k + 2] / 2; ctx.moveTo(A[k] + r + r, A[k + 1] + r); ctx.arc(A[k] + r, A[k + 1] + r, r, 0, Math.PI * 2); }
          ctx.fill();
        }
      }
      // The gold step's default line: the anchor's own aVWAP, by its angle.
      if (angled) {
        const xs = [];
        for (let j = Math.max(K.a, from); j <= to; j++) xs.push(j);
        if (xs.length > 1) { ctx.lineCap = 'round'; strokeAngled(K.a, xs, KNOT_BASE_ALPHA, KNOT_BASE_W); }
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
      ctx.restore();
      return { id: K.id, dots, lv };
    };
    target.useBitmapCoordinateSpace(({ context, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      const k = `${key}|${bitmapSize.width}x${bitmapSize.height}|${hr}|${vr}`;
      let B = this._bmp.get(K.id);
      if (!B || B.k !== k) {
        const cv = B?.cv && B.cv.width === bitmapSize.width && B.cv.height === bitmapSize.height ? B.cv
          : Object.assign(document.createElement('canvas'), { width: bitmapSize.width, height: bitmapSize.height });
        const c2 = cv.getContext('2d');
        c2.setTransform(1, 0, 0, 1, 0, 0); c2.clearRect(0, 0, cv.width, cv.height);
        c2.scale(hr, vr);
        const geo = body(c2, { width: bitmapSize.width / hr, height: bitmapSize.height / vr });
        B = { k, cv, geo };
        this._bmp.set(K.id, B);
      }
      context.drawImage(B.cv, 0, 0);
      this._geos.push(B.geo);
    });
  }
}
