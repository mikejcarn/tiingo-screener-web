/**
 * Shift+A — aVWAP clusters: where the aVWAPs from a stretch of candles bunch
 * up, and which aVWAPs make each bunch.
 *
 * From the anchor (the candle under the mouse, or a ',' window's first
 * candle) every candle's aVWAP is taken as of the current bar (or the
 * window's end), and their values' distribution is built as the density
 * views do (avwap_density.js fanDensity: equal weight, with direction). The
 * high-density zones are its runs of levels at or above AVC_ZONE_FRAC of the
 * densest one that hold at least AVC_MIN_SHARE of all the aVWAPs; a zone's
 * members are the aVWAPs ending inside it.
 *
 * Steps (chart.js toggleClusterAtX, the entry's step — 'members' ('dual'
 * is out of the cycle, its code kept), 'va', 'ldiv' (every aVWAP in the liquidity vs volume class of the
 * level it ends on, that profile beside; a click: low-res), then 'curve'
 * (every aVWAP by its total curvature — how far its direction has turned
 * since it settled — _drawCurve), then 'tension' (fanned out and curved:
 * loaded springs, bow, the envelope over time — _drawTension); a click on the members view's bands or histogram swaps it for
 * 'zones' and back, chart.js toggleClusterLinesAt):
 *  'dual'    the distribution as the '<' profile's purple / orange ('both'):
 *            right of the current candle, each level's density against half
 *            the densest — orange as far as it's above (the orange mounds are
 *            the density zones), indigo as far as it's below (the gaps
 *            between them), the densest level solid orange; each orange
 *            mound's peak a thin orange line across the span (the densest
 *            one's stronger). No aVWAP lines (cheap to draw).
 *  'zones'   every aVWAP from its candle to now in its direction color
 *            (avwap_density.js drawAvwapFan: grey flat, teal → neon green
 *            rising, red → magenta falling, more electric the steeper) —
 *            faint, the zones' members bright (no bands or level lines); the
 *            distribution as a histogram right of the current candle (each
 *            level in its net direction color, the zones' levels bright), each
 *            zone labelled with its share of the aVWAPs and its member count.
 *  'members' only the members, the bands and peaks, and the histogram.
 *  'va'      (a click on its band or histogram: low-res — at most
 *            AVC_LOWRES_LINES aVWAPs, each a point every AVC_LOWRES_PX, for
 *            replay speed) the aVWAP value area: like a volume profile's, grown from the
 *            densest level outward (each step taking the denser neighbor)
 *            until it holds AVC_VA (70%, as a volume profile's) of the
 *            aVWAPs — only its aVWAPs, bright (the rest left out; no band fill); the densest level as a line, the edges dashed, the
 *            histogram's levels shaded the same way, labelled with the
 *            band's price width (in ATR) and how many aVWAPs end in it.
 * A further press removes it.
 */
import { fanDensity, netRgb, drawAvwapFan, avwapAt, avwapKeyRgb, rampRgb } from './avwap_density.js';

const AVC_ZONE_FRAC  = 0.4;    // a zone: levels at or above this share of the densest…
const AVC_MIN_SHARE  = 0.05;   // …holding at least this share of all the aVWAPs
const AVC_PEAK_W     = 1.5;
const AVC_LDIV_BINS  = 120;    // 'ldiv': the liquidity vs volume profile's levels…
const AVC_LDIV_ALPHA = [0.07, 0.8, 0.3, 0.85];   // …line opacity by class [none, liquidity (yellow), volume (grey), both (orange)]…
const AVC_LDIV_NONE_RGB = '200,200,200';          // …unclassed lines
const AVC_CURVE_K    = 5;      // 'curve': total curvature — slope over the last K bars against…
const AVC_CURVE_SETTLE = 5;    // …its slope over K bars once this many in (its first jumps skipped)…
const AVC_CURVE_Q    = 0.9;    // …|bend| scaled by this quantile of the fan's (full color at it and past)…
const AVC_CURVE_MIN  = 0.12;   // …ranked under this (after AVC_RANK_GAMMA): the least curved, faint grey…
const AVC_RECENT_HALF = 0.25;  // …ranks weighted to the newer lines: weight halves every this share of the fan's span in age…
const AVC_RECENT_MIN = 15;     // …(at least this many bars)…
const AVC_RANK_GAMMA = 2;      // …lines colored by rank against each other, squared: the top few neon / magenta, the middle teal / red
const AVC_CURVE_STEPS = 10;    // …strength in this many steps (batched paths)…
const AVC_CURVE_ALPHA = [0.06, 0.35, 0.95];   // …opacity [flat, just curved, most curved]…
const AVC_CURVE_FLAT_RGB = '150,150,150';
const AVC_CURVE_BINS = 60;     // …its histogram's levels
const AVC_TEN_STRETCH = 3;     // 'tension': stretch from price full at this many ATR…
const AVC_TEN_SAMPLES = 40;    // …bow sampled at most this many points along each line…
const AVC_TEN_ENV_Q  = 0.1;    // …envelope view: the band between these quantiles of the aVWAPs…
const AVC_TEN_ENV_MAX = 300;   // …at most this many aVWAPs per bar…
const AVC_TEN_ENV_ALPHA = [0.08, 0.4];   // …opacity mixed → all bending one way
const AVC_HIST_GAP   = 6;      // histogram: this far right of the current candle (plus one candle)…
const AVC_HIST_W     = 120;    // …its longest bar at most this long (px), within the room before the price axis…
const AVC_HIST_ALPHA = [0.22, 0.8];   // …levels outside / inside a zone
const AVC_LABEL      = 'rgba(220,220,220,0.85)';
const AVC_DUAL_W     = 160;              // 'dual': its longest bar at most this long (px)…
const AVC_DUAL_RGB   = '255,127,0';      // …volume orange above half the densest…
const AVC_DUAL_LVN   = '116,72,255';     // …indigo below (as the '<' profile)…
const AVC_DUAL_ALPHA = [0.55, 0.35];     // …[orange, indigo]…
const AVC_DUAL_PEAK_ALPHA = [0.55, 0.9]; // …mound peak lines [each, the densest]
const AVC_VA         = 0.7;             // 'va': the value area's share of the aVWAPs (a 50% core was tried alongside)…
const AVC_LOWRES_LINES = 40;            // …low-res (a click): at most this many aVWAP lines…
const AVC_LOWRES_PX  = 4;               // …each with a point only every this many px

/** The clusters of anchor a's aVWAPs as of bar top: { P (the fanDensity
 * profile), zones: [{ b0, b1, lo, hi, peak, share, rgb, n }] } — or null. */
/** Rank each value against the rest (0 … 1 by |value|, ties shared),
 * curved by AVC_RANK_GAMMA so only the top of the fan reaches the ramp's
 * electric end: Map key → k. Zero values get 0. */
function rankK(entries, weight = null) {
  // weight(key) (recency, see recencyW): each value scaled by it before ranking.
  if (weight) entries = [...entries].map(([k, v]) => [k, v * weight(k)]);
  const list = [...entries].filter(([, v]) => v !== 0).sort((p, q) => Math.abs(p[1]) - Math.abs(q[1]));
  const out = new Map(), n = list.length;
  list.forEach(([k], i) => out.set(k, n > 1 ? Math.pow(i / (n - 1), AVC_RANK_GAMMA) : 1));
  return out;
}

/** Recency weight for the curvature ranks: an aVWAP anchored at c, as of
 * top over a fan from a, halves every AVC_RECENT_HALF of the fan's span in
 * age (at least AVC_RECENT_MIN bars) — the newer lines' curves first. */
function recencyW(a, top) {
  const half = Math.max(AVC_RECENT_MIN, (top - a) * AVC_RECENT_HALF);
  return c => Math.pow(0.5, (top - c) / half);
}

export function avwapClusters(engine, a, top) {
  const P = fanDensity(engine, a, top, true, true);
  if (!P || !(P.max > 0)) return null;
  const nB = P.dens.length, zones = [];
  for (let b = 0; b < nB; b++) {
    if (P.dens[b] < AVC_ZONE_FRAC * P.max) continue;
    let e = b, mass = 0, up = 0, dn = 0, pk = b;
    while (e + 1 < nB && P.dens[e + 1] >= AVC_ZONE_FRAC * P.max) e++;
    for (let k = b; k <= e; k++) {
      mass += P.dens[k]; up += P.slUp[k]; dn += P.slDn[k];
      if (P.dens[k] > P.dens[pk]) pk = k;
    }
    const share = mass / P.sum;
    if (share >= AVC_MIN_SHARE) zones.push({ b0: b, b1: e, lo: P.lo + b * P.step, hi: P.lo + (e + 1) * P.step,
      peak: P.lo + (pk + 0.5) * P.step, share, rgb: netRgb(up, dn, mass), n: 0 });
    b = e;
  }
  const atr = engine._getAtr(14)[top];
  for (let c = a; c <= top; c++) {
    const av = avwapAt(engine, c, top, atr);
    const z = av && zones.find(z => av.end >= z.lo && av.end <= z.hi);
    if (z) z.n++;
  }
  return { P, zones };
}

/** The aVWAP value areas of a profile P (fanDensity) for each share in
 * shares: [{ b0, b1, lo, hi }] — grown from the densest level, each step
 * adding the denser neighbor (as a volume profile's value area). */
export function avwapValueAreas(P, shares = [AVC_VA]) {
  const n = P.dens.length;
  let pk = 0;
  for (let b = 1; b < n; b++) if (P.dens[b] > P.dens[pk]) pk = b;
  return shares.map(sh => {
    let b0 = pk, b1 = pk, acc = P.dens[pk];
    while (acc < sh * P.sum && (b0 > 0 || b1 < n - 1)) {
      const dn = b0 > 0 ? P.dens[b0 - 1] : -1, up = b1 < n - 1 ? P.dens[b1 + 1] : -1;
      if (up >= dn) acc += P.dens[++b1]; else acc += P.dens[--b0];
    }
    return { b0, b1, lo: P.lo + b0 * P.step, hi: P.lo + (b1 + 1) * P.step, pk: P.lo + (pk + 0.5) * P.step };
  });
}

export class AvwapClusterPrimitive {
  constructor(cm) {
    this._cm = cm;
    this._cache = new Map();   // entry id → { key, data }
    const renderer = { draw: target => this._draw(target) };
    this._views = [{ renderer: () => renderer, zOrder: () => 'bottom' }];
  }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._request = requestUpdate; }
  detached() { this._chart = this._series = this._request = null; }
  paneViews() { return this._views; }
  update() { this._request?.(); }

  /** An entry's clusters, for checks. */
  clusters(id) { return this._cache.get(id)?.data ?? null; }

  /** The entry id whose members / zones view is at chart-local (x, y) as
   * last drawn — on a zone band across its span or on its histogram — or null. */
  hitTest(x, y) {
    for (const g of [...(this._geo ?? [])].reverse()) {
      if (x >= g.hx0 - 4 && x <= g.hx1 + 4 && y >= g.hy0 && y <= g.hy1) return g.id;
      if (x >= g.x0 && x <= g.xr && g.bands.some(([a, b]) => y >= a - 4 && y <= b + 4)) return g.id;
    }
    return null;
  }

  _draw(target) {
    this._geo = [];
    const e = this._cm._engine, list = this._cm._avClusterList ?? [];
    if (!e || !this._chart || !this._series) return;
    for (const C of list) {
      const key = `${C.a}|${C.top}`;
      let c = this._cache.get(C.id);
      if (!c || c.key !== key || c.engine !== e) this._cache.set(C.id, c = { key, engine: e, data: avwapClusters(e, C.a, C.top) });
      if (!c.data) continue;
      if (C.step === 'dual') this._drawDual(target, C, c.data);
      else if (C.step === 'va') this._drawVa(target, C, c.data);
      else if (C.step === 'ldiv') this._drawLdiv(target, C, e);
      else if (C.step === 'curve') this._drawCurve(target, C, e);
      else if (C.step === 'tension') this._drawTension(target, C, e);
      else this._drawOne(target, C, c.data);
    }
  }
  /** 'ldiv': every aVWAP from C.a (thinned as drawAvwapFan does; low-res by
   * a click as the value area's) in the '<' liquidity vs volume class of the
   * level it ends on as of C.top — yellow liquidity (a cost basis on a deep,
   * absorbent level), orange both, grey volume (on a level only fast volume
   * passed through), unclassed faint — on that profile over the same span,
   * drawn right of the current candle so the colors' source shows. */
  /** Each aVWAP's total curvature as of top — how much its direction has
   * turned over its life: its slope now (over the last AVC_CURVE_K bars)
   * minus its slope once settled (over the K bars after its first
   * AVC_CURVE_SETTLE), in ATR per bar (the integral of its curvature).
   * + it turned up (a U: fell, now rises — or a fall flattening), − it
   * turned down (an arch). Straight lines, however steep: 0. Younger than
   * SETTLE + 2K bars: not measured. { bend: Map c → turn, scale
   * (AVC_CURVE_Q quantile of |turn|) }. */
  _curveData(e, a, top) {
    const cv = e._cumVol, cp = e._cumPV, K = AVC_CURVE_K, S = AVC_CURVE_SETTLE, atr = e._getAtr(14)[top];
    if (!(atr > 0)) return null;
    const v0 = c => (c > 0 ? cv[c - 1] : 0), p0 = c => (c > 0 ? cp[c - 1] : 0);
    const at = (c, t) => { const v = cv[t] - v0(c); return v > 0 ? (cp[t] - p0(c)) / v : null; };
    const bend = new Map(), mags = [];
    for (let c = a; c <= top - S - 2 * K; c++) {
      const s0a = at(c, c + S), s0b = at(c, c + S + K), s1a = at(c, top - K), s1b = at(c, top);
      if (s0a == null || s0b == null || s1a == null || s1b == null) continue;
      const turn = ((s1b - s1a) - (s0b - s0a)) / K / atr;
      bend.set(c, turn); mags.push(Math.abs(turn));
    }
    if (!mags.length) return null;
    mags.sort((p, q) => p - q);
    const scale = mags[Math.min(mags.length - 1, Math.floor(mags.length * AVC_CURVE_Q))] || mags.at(-1);
    return scale > 0 ? { bend, scale } : null;
  }

  /** 'curve': every aVWAP from C.a (too young to measure left out),
   * colored by its total curvature (how far its direction has turned over
   * its life) — turned up teal → neon green, turned down red → magenta, by |bend| against the fan's AVC_CURVE_Q quantile — the
   * barely curved ones faint grey; with a histogram right of the current
   * candle of where the bending ones end (each level its total bend, net
   * color). A click on the histogram: turned-up only → turned-down only →
   * per-bar (average curvature, both sides) → both (C.curveSide); low-res carries over from the value area / fan
   * steps; Shift+click hides the histogram as in the other steps. */
  _drawCurve(target, C, e) {
    const key = `${C.a}|${C.top}`;
    let K = this._curve?.get(C.id);
    if (!K || K.key !== key || K.engine !== e) (this._curve ??= new Map()).set(C.id, K = { key, engine: e, D: this._curveData(e, C.a, C.top) });
    const D = K.D;
    if (!D) return;
    // Relative to each other: each line's rank in the fan by |turn| (rankK).
    D.rank ??= rankK(D.bend, recencyW(C.a, C.top));
    // Per-bar view (C.curveSide 'per', a click): ranked by average curvature —
    // total turn ÷ the line's measured length in bars — with no recency
    // weight (short lines already gain): tight hooks over long gentle sweeps.
    const perBar = C.curveSide === 'per';
    if (perBar) D.rankPer ??= rankK([...D.bend].map(([c, b]) => [c, b / Math.max(1, C.top - c - AVC_CURVE_SETTLE)]));
    const R = perBar ? D.rankPer : D.rank;
    const steps = AVC_CURVE_STEPS, kOf = c => R.get(c) ?? 0;
    // C.curveSide (a click): 'up' / 'down' — only that side highlighted, the other drawn as the straight ones.
    const side = C.curveSide, off = b => (side === 'up' && b < 0) || (side === 'down' && b >= 0);
    const style = (c) => {
      const b = D.bend.get(c);
      if (b == null) return null;
      const q = Math.round(kOf(c) * steps) / steps;
      if (q < AVC_CURVE_MIN || off(b)) return `rgba(${AVC_CURVE_FLAT_RGB},${AVC_CURVE_ALPHA[0]})`;
      return `rgba(${rampRgb(b >= 0, q)},${(AVC_CURVE_ALPHA[1] + (AVC_CURVE_ALPHA[2] - AVC_CURVE_ALPHA[1]) * q).toFixed(2)})`;
    };
    const ts = this._chart.timeScale(), yOf = p => this._series.priceToCoordinate(p);
    const xr = ts.logicalToCoordinate(C.top);
    if (xr == null) return;
    // Where the bending ones end: per level, the up and down bend summed.
    const cv = e._cumVol, cp = e._cumPV, ends = [];
    let lo = Infinity, hi = -Infinity;
    for (const [c, b] of D.bend) {
      const v = cv[C.top] - (c > 0 ? cv[c - 1] : 0);
      if (!(v > 0)) continue;
      const p = (cp[C.top] - (c > 0 ? cp[c - 1] : 0)) / v;
      ends.push([p, b, c]); lo = Math.min(lo, p); hi = Math.max(hi, p);
    }
    const nb = AVC_CURVE_BINS, bs = hi > lo ? (hi - lo) / nb : 1, up = new Float64Array(nb), dn = new Float64Array(nb);
    for (const [p, b, c] of ends) {
      const k = Math.min(nb - 1, Math.floor((p - lo) / bs)), m = R.get(c) ?? 0;
      if (m < AVC_CURVE_MIN || off(b)) continue;
      if (b >= 0) up[k] += m; else dn[k] += m;
    }
    let hmax = 0;
    for (let k = 0; k < nb; k++) hmax = Math.max(hmax, up[k] + dn[k]);
    const xs = xr + AVC_HIST_GAP + ts.options().barSpacing, W = Math.max(24, Math.min(AVC_HIST_W, ts.width() - xs - 40));
    const yT = yOf(lo + nb * bs), yB = yOf(lo);
    if (yT != null && yB != null) this._geo.push({ id: C.id, x0: xs, xr: xs, hx0: xs, hx1: xs + W, hy0: Math.min(yT, yB), hy1: Math.max(yT, yB), bands: [] });
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      drawAvwapFan(ctx, this._chart, this._series, e, C.top, [{ from: C.a, hide: (end, c) => !D.bend.has(c) }], undefined,
        { styleOf: (end, c) => style(c), ...(C.lowRes ? { maxLines: AVC_LOWRES_LINES, minPx: AVC_LOWRES_PX } : {}) });
      if (C.noProfile || !(hmax > 0)) return;
      ctx.save();
      for (let k = 0; k < nb; k++) {
        const t = up[k] + dn[k];
        if (!(t > 0)) continue;
        const ya = yOf(lo + (k + 1) * bs), yb = yOf(lo + k * bs);
        if (ya == null || yb == null) continue;
        const net = (up[k] - dn[k]) / t;
        ctx.fillStyle = `rgba(${rampRgb(net >= 0, 0.35 + 0.65 * Math.abs(net))},${(0.25 + 0.55 * t / hmax).toFixed(2)})`;
        const a = Math.round(ya);
        ctx.fillRect(xs, a, t / hmax * W, Math.max(1, Math.round(yb) - a));
      }
      ctx.restore();
    });
  }

  /** 'tension' data as of top, per aVWAP c measured (old enough, as
   * _curveData): stretch (close − it, ATR: + it's below price), turn (its
   * total curvature, as _curveData), bow (how far its path sags from the
   * straight chord between its settled start and now, ATR, signed + below
   * the chord — a U — and − above — an arch), and spring (0 … 1: stretched
   * AND bending toward price — a loaded spring: stretch toward full at
   * AVC_TEN_STRETCH ATR, times its turn against the fan's AVC_CURVE_Q
   * quantile; 0 when bending away). Plus scales for bow. */
  _tensionData(e, a, top) {
    const T = this._curveData(e, a, top);
    if (!T) return null;
    const cv = e._cumVol, cp = e._cumPV, S = AVC_CURVE_SETTLE, atr = e._getAtr(14)[top], close = e._closes?.[top];
    if (!(atr > 0) || close == null) return null;
    const v0 = c => (c > 0 ? cv[c - 1] : 0), p0 = c => (c > 0 ? cp[c - 1] : 0);
    const at = (c, t) => { const v = cv[t] - v0(c); return v > 0 ? (cp[t] - p0(c)) / v : null; };
    const rows = new Map(), bows = [];
    for (const [c, turn] of T.bend) {
      const now = at(c, top);
      if (now == null) continue;
      const stretch = (close - now) / atr;
      // Bow: the largest deviation from the chord, sampled at most AVC_TEN_SAMPLES points.
      const j0 = c + S, ya = at(c, j0), n = top - j0, step = Math.max(1, Math.ceil(n / AVC_TEN_SAMPLES));
      let bow = 0;
      if (ya != null && n > 0) for (let j = j0 + step; j < top; j += step) {
        const y = at(c, j);
        if (y == null) continue;
        const d = (ya + (now - ya) * (j - j0) / n - y) / atr;   // + the path below its chord
        if (Math.abs(d) > Math.abs(bow)) bow = d;
      }
      const toward = Math.sign(turn) === Math.sign(stretch) && stretch !== 0;
      const spring = toward ? Math.min(1, Math.abs(stretch) / AVC_TEN_STRETCH) * Math.min(1, Math.abs(turn) / T.scale) : 0;
      rows.set(c, { c, stretch, turn, bow, spring });
      bows.push(Math.abs(bow));
    }
    if (!rows.size) return null;
    bows.sort((p, q) => p - q);
    const bowScale = bows[Math.min(bows.length - 1, Math.floor(bows.length * AVC_CURVE_Q))] || bows.at(-1) || 1;
    return { rows, bowScale, close, atr };
  }

  /** The fan's envelope over time, as of each bar t (no lookahead; cached
   * per anchor and extended as replay advances): the band between its
   * AVC_TEN_ENV_Q and 1 − AVC_TEN_ENV_Q quantiles of the aVWAPs' values at
   * t, and its net bend (the measured aVWAPs' local turn over 2K bars,
   * turned-up share minus turned-down share, weighted by size, −1 … 1). */
  _envRows(e, a, top) {
    let T = this._env;
    if (!T || T.a !== a || T.engine !== e || T.bars !== e._bars) T = this._env = { a, engine: e, bars: e._bars, rows: [] };
    const cv = e._cumVol, cp = e._cumPV, K = AVC_CURVE_K, A = e._getAtr(14);
    const v0 = c => (c > 0 ? cv[c - 1] : 0), p0 = c => (c > 0 ? cp[c - 1] : 0);
    const at = (c, t) => { const v = cv[t] - v0(c); return v > 0 ? (cp[t] - p0(c)) / v : null; };
    for (let t = a + T.rows.length; t <= top; t++) {
      const vals = [];
      let up = 0, dn = 0;
      const stride = Math.max(1, Math.ceil((t - a + 1) / AVC_TEN_ENV_MAX));
      for (let c = a; c <= t; c += stride) {
        const y = at(c, t);
        if (y == null) continue;
        vals.push(y);
        if (c <= t - 2 * K && A[t] > 0) {
          const y1 = at(c, t - K), y0 = at(c, t - 2 * K);
          if (y1 != null && y0 != null) { const b = ((y - y1) - (y1 - y0)) / K / A[t]; if (b > 0) up += b; else dn -= b; }
        }
      }
      if (vals.length < 3) { T.rows.push(null); continue; }
      vals.sort((p, q) => p - q);
      const q = f => vals[Math.min(vals.length - 1, Math.max(0, Math.round(f * (vals.length - 1))))];
      T.rows.push({ lo: q(AVC_TEN_ENV_Q), hi: q(1 - AVC_TEN_ENV_Q), net: up + dn > 0 ? (up - dn) / (up + dn) : 0,
                    spread: A[t] > 0 ? (q(1 - AVC_TEN_ENV_Q) - q(AVC_TEN_ENV_Q)) / A[t] : 0 });
    }
    return T.rows;
  }

  /** 'tension': fanned-out and curved — the setups for a breakout or a
   * snap-back. Its click views (C.tenView):
   *  'spring' (default) loaded springs — aVWAPs both stretched from price
   *           and bending toward it: below price and turning up teal →
   *           neon, above and turning down red → magenta, by spring; the
   *           rest faint. Histogram right of the current candle: where the
   *           loaded ones end (their summed spring, colored by side).
   *  'bow'    each aVWAP by its bow (how visibly its path sags from a
   *           straight line, ATR): U teal → neon, arch red → magenta;
   *           histogram likewise.
   *  'env'    the fan's envelope over time: a column per candle spanning the
   *           middle of its aVWAPs as of that candle, teal where they're
   *           mostly bending up, red down, grey mixed — watch it widen
   *           (fanning out) and price stretch away from it or snap back. */
  _drawTension(target, C, e) {
    const view = C.tenView ?? 'spring';
    const ts = this._chart.timeScale(), yOf = p => this._series.priceToCoordinate(p);
    const xr = ts.logicalToCoordinate(C.top);
    if (xr == null) return;
    const xs = xr + AVC_HIST_GAP + ts.options().barSpacing, W = Math.max(24, Math.min(AVC_HIST_W, ts.width() - xs - 40));
    if (view === 'env') {
      const rows = this._envRows(e, C.a, C.top), range = ts.getVisibleLogicalRange();
      if (!range) return;
      const half = ts.options().barSpacing / 2;
      const from = Math.max(C.a, Math.floor(range.from) - 1), to = Math.min(C.top, Math.ceil(range.to) + 1);
      let lo = Infinity, hi = -Infinity;
      target.useMediaCoordinateSpace(({ context: ctx }) => {
        ctx.save();
        for (let i = from; i <= to; i++) {
          const R = rows[i - C.a], x = ts.logicalToCoordinate(i);
          if (!R || x == null) continue;
          const ya = yOf(R.hi), yb = yOf(R.lo);
          if (ya == null || yb == null) continue;
          lo = Math.min(lo, R.lo); hi = Math.max(hi, R.hi);
          const k = Math.abs(R.net);
          ctx.fillStyle = `rgba(${k < 0.15 ? AVC_CURVE_FLAT_RGB : rampRgb(R.net >= 0, 0.3 + 0.7 * k)},${(AVC_TEN_ENV_ALPHA[0] + (AVC_TEN_ENV_ALPHA[1] - AVC_TEN_ENV_ALPHA[0]) * k).toFixed(3)})`;
          ctx.fillRect(x - half, Math.min(ya, yb), half * 2, Math.max(1, Math.abs(yb - ya)));
        }
        ctx.restore();
      });
      // For hitTest (a click steps the view): across the span over the envelope's range.
      const yT = yOf(hi), yB = yOf(lo), x0 = Math.max(0, ts.logicalToCoordinate(C.a) ?? 0);
      if (yT != null && yB != null) this._geo.push({ id: C.id, x0, xr, hx0: x0, hx1: xr, hy0: Math.min(yT, yB), hy1: Math.max(yT, yB), bands: [] });
      return;
    }
    const key = `${C.a}|${C.top}`;
    let K = this._tension?.get(C.id);
    if (!K || K.key !== key || K.engine !== e) (this._tension ??= new Map()).set(C.id, K = { key, engine: e, D: this._tensionData(e, C.a, C.top) });
    const D = K.D;
    if (!D) return;
    // Each line's score (0 … 1) and side (true: teal ramp).
    // Relative to each other: each line's rank in the fan (rankK) by bow, or by spring.
    const rw = recencyW(C.a, C.top);
    D.rankBow ??= rankK([...D.rows].map(([c, r]) => [c, r.bow]), rw);
    D.rankSpring ??= rankK([...D.rows].map(([c, r]) => [c, r.spring]), rw);
    const score = r => (view === 'bow' ? D.rankBow.get(r.c) ?? 0 : D.rankSpring.get(r.c) ?? 0);
    const sideUp = r => (view === 'bow' ? r.bow >= 0 : r.stretch >= 0);
    const steps = AVC_CURVE_STEPS;
    const style = c => {
      const r = D.rows.get(c);
      if (!r) return null;
      const q = Math.round(score(r) * steps) / steps;
      if (q < AVC_CURVE_MIN) return `rgba(${AVC_CURVE_FLAT_RGB},${AVC_CURVE_ALPHA[0]})`;
      return `rgba(${rampRgb(sideUp(r), q)},${(AVC_CURVE_ALPHA[1] + (AVC_CURVE_ALPHA[2] - AVC_CURVE_ALPHA[1]) * q).toFixed(2)})`;
    };
    // Where the scoring ones end: per level, the up / down sides summed.
    const ends = [];
    let lo = Infinity, hi = -Infinity;
    for (const [c, r] of D.rows) {
      const p = D.close - r.stretch * D.atr;
      ends.push([p, r]); lo = Math.min(lo, p); hi = Math.max(hi, p);
    }
    const nb = AVC_CURVE_BINS, bs = hi > lo ? (hi - lo) / nb : 1, up = new Float64Array(nb), dn = new Float64Array(nb);
    for (const [p, r] of ends) {
      const m = score(r);
      if (m < AVC_CURVE_MIN) continue;
      const k = Math.min(nb - 1, Math.floor((p - lo) / bs));
      if (sideUp(r)) up[k] += m; else dn[k] += m;
    }
    let hmax = 0;
    for (let k = 0; k < nb; k++) hmax = Math.max(hmax, up[k] + dn[k]);
    const yT = yOf(lo + nb * bs), yB = yOf(lo);
    if (yT != null && yB != null) this._geo.push({ id: C.id, x0: xs, xr: xs, hx0: xs, hx1: xs + W, hy0: Math.min(yT, yB) - 4, hy1: Math.max(yT, yB) + 4, bands: [] });
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      drawAvwapFan(ctx, this._chart, this._series, e, C.top, [{ from: C.a, hide: (end, c) => !D.rows.has(c) }], undefined,
        { styleOf: (end, c) => style(c), ...(C.lowRes ? { maxLines: AVC_LOWRES_LINES, minPx: AVC_LOWRES_PX } : {}) });
      if (C.noProfile || !(hmax > 0)) return;
      ctx.save();
      for (let k = 0; k < nb; k++) {
        const t = up[k] + dn[k];
        if (!(t > 0)) continue;
        const ya = yOf(lo + (k + 1) * bs), yb = yOf(lo + k * bs);
        if (ya == null || yb == null) continue;
        const net = (up[k] - dn[k]) / t;
        ctx.fillStyle = `rgba(${rampRgb(net >= 0, 0.35 + 0.65 * Math.abs(net))},${(0.25 + 0.55 * t / hmax).toFixed(2)})`;
        const a = Math.round(ya);
        ctx.fillRect(xs, a, t / hmax * W, Math.max(1, Math.round(yb) - a));
      }
      ctx.restore();
    });
  }

  _drawLdiv(target, C, e) {
    const key = `${C.a}|${C.top}`;
    let L = this._ldiv?.get(C.id);
    if (!L || L.key !== key || L.engine !== e) {
      (this._ldiv ??= new Map()).set(C.id, L = { key, engine: e, P: e.liqVolProfile?.(C.a, C.top, AVC_LDIV_BINS) ?? null });
    }
    const P = L.P;
    if (!P) return;
    const clsAt = p => {
      const b = Math.floor((p - P.priceMin) / P.binSize);
      return b >= 0 && b < P.cls.length ? P.cls[b] : 0;
    };
    const style = AVC_LDIV_ALPHA.map((a, c) => `rgba(${c ? P.rgb[c] : AVC_LDIV_NONE_RGB},${a})`);
    const ts = this._chart.timeScale(), yOf = p => this._series.priceToCoordinate(p);
    const xr = ts.logicalToCoordinate(C.top);
    if (xr == null) return;
    const xs = xr + AVC_HIST_GAP + ts.options().barSpacing, W = Math.max(24, Math.min(AVC_HIST_W, ts.width() - xs - 40));
    // For hitTest (a click toggles low-res): the profile's box.
    const yT = yOf(P.priceMin + P.cls.length * P.binSize), yB = yOf(P.priceMin);
    if (yT != null && yB != null) this._geo.push({ id: C.id, x0: xs, xr: xs, hx0: xs, hx1: xs + W, hy0: Math.min(yT, yB), hy1: Math.max(yT, yB), bands: [] });
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      drawAvwapFan(ctx, this._chart, this._series, e, C.top, [{ from: C.a }], undefined,
        { styleOf: end => style[clsAt(end)], ...(C.lowRes ? { maxLines: AVC_LOWRES_LINES, minPx: AVC_LOWRES_PX } : {}) });
      ctx.save();
      // C.noProfile (a Shift+click): the aVWAPs only — the profile's place stays clickable.
      for (let b = 0; b < P.cls.length; b++) {
        const c = P.cls[b];
        if (C.noProfile || !c || !(P.max > 0)) continue;
        const ya = yOf(P.priceMin + (b + 1) * P.binSize), yb = yOf(P.priceMin + b * P.binSize);
        if (ya == null || yb == null) continue;
        ctx.fillStyle = `rgba(${P.rgb[c]},${c === 2 ? 0.3 : 0.55})`;
        ctx.fillRect(xs, Math.round(ya), Math.abs(P.D[b]) / P.max * W, Math.max(1, Math.round(yb) - Math.round(ya)));
      }
      ctx.restore();
    });
  }


  _drawOne(target, C, { P, zones }) {
    const e = this._cm._engine, ts = this._chart.timeScale(), yOf = p => this._series.priceToCoordinate(p);
    const x0 = Math.max(0, ts.logicalToCoordinate(C.a) ?? 0), xr = ts.logicalToCoordinate(C.top);
    if (xr == null) return;
    const zoneOf = end => zones.find(z => end >= z.lo && end <= z.hi);
    const members = C.step === 'members';
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      // (No band fills or peak lines: clutter. The zones' price ranges stay click targets — hitTest.)
      drawAvwapFan(ctx, this._chart, this._series, e, C.top, [{
        from: C.a,
        bright: end => !!zoneOf(end),
        hide: members ? end => !zoneOf(end) : null,
      }]);
      ctx.save();
      // (No zone peak lines: clutter — the bands and bright aVWAPs show the zones.)
      // The distribution as a histogram right of the current candle.
      const xs = xr + AVC_HIST_GAP + ts.options().barSpacing, W = Math.max(24, Math.min(AVC_HIST_W, ts.width() - xs - 40));
      // For hitTest (a click toggles members ↔ zones): the histogram and the bands.
      const yHi = yOf(P.lo + P.dens.length * P.step), yLo = yOf(P.lo);
      this._geo.push({ id: C.id, x0, xr, hx0: xs, hx1: xs + W, hy0: Math.min(yHi ?? 0, yLo ?? 0), hy1: Math.max(yHi ?? 0, yLo ?? 0),
        bands: zones.map(z => [yOf(z.hi), yOf(z.lo)]).filter(([a, b]) => a != null && b != null) });
      const inZone = b => zones.some(z => b >= z.b0 && b <= z.b1);
      // C.noProfile (a Shift+click): the aVWAPs only — no histogram or labels; its place stays clickable.
      if (!C.noProfile) for (let b = 0; b < P.dens.length; b++) {
        const t = P.dens[b] / P.max;
        if (t < 0.01) continue;
        const ya = yOf(P.lo + (b + 1) * P.step), yb = yOf(P.lo + b * P.step);
        if (ya == null || yb == null) continue;
        const a = Math.round(ya), z = Math.max(a + 1, Math.round(yb));
        ctx.fillStyle = `rgba(${netRgb(P.slUp[b], P.slDn[b], P.dens[b])},${AVC_HIST_ALPHA[inZone(b) ? 1 : 0]})`;
        ctx.fillRect(xs, a, t * W, z - a);
      }
      // Each zone's share of the aVWAPs and its member count, past its bar.
      ctx.font = '10px sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = AVC_LABEL;
      if (!C.noProfile) for (const z of zones) {
        const y = yOf(z.peak);
        if (y == null) continue;
        ctx.fillText(`${Math.round(z.share * 100)}% · ${z.n}`, xs + W + 4, y);
      }
      ctx.restore();
    });
  }

  /** The 'va' step: the aVWAP value area (see the header). */
  _drawVa(target, C, { P }) {
    const e = this._cm._engine, ts = this._chart.timeScale(), yOf = p => this._series.priceToCoordinate(p);
    const x0 = Math.max(0, ts.logicalToCoordinate(C.a) ?? 0), xr = ts.logicalToCoordinate(C.top);
    if (xr == null) return;
    const [va] = avwapValueAreas(P);
    const inVa = end => end >= va.lo && end <= va.hi;
    const atr = e._getAtr(14)[C.top];
    let nVa = 0;
    for (let c = C.a; c <= C.top; c++) { const av = avwapAt(e, c, C.top, atr); if (av && inVa(av.end)) nVa++; }
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      const ya = yOf(va.hi);   // (no band fill: the bright aVWAPs and the dashed edges show it)
      // Only its aVWAPs, bright (the rest left out: fewer lines to draw).
      // Low-res (a click — C.lowRes): at most AVC_LOWRES_LINES of them, each a point every AVC_LOWRES_PX.
      drawAvwapFan(ctx, this._chart, this._series, e, C.top, [{ from: C.a, bright: inVa, hide: end => !inVa(end) }], undefined,
        C.lowRes ? { maxLines: AVC_LOWRES_LINES, minPx: AVC_LOWRES_PX } : {});
      ctx.save();
      // (No level lines: the bright aVWAPs and the histogram show the value area.)
      // Histogram: each level in its net direction color, the value area's bright.
      const xs = xr + AVC_HIST_GAP + ts.options().barSpacing, W = Math.max(24, Math.min(AVC_HIST_W, ts.width() - xs - 70));
      if (!C.noProfile) for (let b = 0; b < P.dens.length; b++) {   // (C.noProfile, a Shift+click: the aVWAPs only)
        const t = P.dens[b] / P.max;
        if (t < 0.01) continue;
        const y0 = yOf(P.lo + (b + 1) * P.step), y1 = yOf(P.lo + b * P.step);
        if (y0 == null || y1 == null) continue;
        const a = Math.round(y0), z = Math.max(a + 1, Math.round(y1));
        ctx.fillStyle = `rgba(${netRgb(P.slUp[b], P.slDn[b], P.dens[b])},${AVC_HIST_ALPHA[b >= va.b0 && b <= va.b1 ? 1 : 0]})`;
        ctx.fillRect(xs, a, t * W, z - a);
      }
      // For hitTest (a click toggles low-res): the histogram, and the value area across the span.
      const yH = yOf(P.lo + P.dens.length * P.step), yL = yOf(P.lo), yv0 = yOf(va.hi), yv1 = yOf(va.lo);
      this._geo.push({ id: C.id, x0, xr, hx0: xs, hx1: xs + W, hy0: Math.min(yH ?? 0, yL ?? 0), hy1: Math.max(yH ?? 0, yL ?? 0),
        bands: yv0 != null && yv1 != null ? [[yv0, yv1]] : [] });
      // Label: its width in ATR and its aVWAP count, at its top edge.
      if (ya != null && !C.noProfile) {
        ctx.font = '10px sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = AVC_LABEL;
        const w = atr > 0 ? ` ${((va.hi - va.lo) / atr).toFixed(1)} ATR` : '';
        ctx.fillText(`${Math.round(AVC_VA * 100)}%${w} · ${nVa}${C.lowRes ? ' · low-res' : ''}`, xs + W + 4, ya);
      }
      ctx.restore();
    });
  }

  /** The 'dual' step: the distribution as purple / orange (see the header). */
  _drawDual(target, C, { P }) {
    const ts = this._chart.timeScale(), yOf = p => this._series.priceToCoordinate(p);
    const x0 = Math.max(0, ts.logicalToCoordinate(C.a) ?? 0), xr = ts.logicalToCoordinate(C.top);
    if (xr == null) return;
    const n = P.dens.length, T = b => P.dens[b] / P.max;
    // The distribution's own extent (its padding levels left out).
    let b0 = 0, b1 = n - 1;
    while (b0 < n && T(b0) < 0.01) b0++;
    while (b1 > b0 && T(b1) < 0.01) b1--;
    let pk = b0;
    for (let b = b0; b <= b1; b++) if (P.dens[b] > P.dens[pk]) pk = b;
    // Each orange mound's peak (runs above half the densest).
    const peaks = [];
    for (let b = b0; b <= b1; b++) {
      if (T(b) <= 0.5) continue;
      let e = b, m = b;
      while (e + 1 <= b1 && T(e + 1) > 0.5) { e++; if (P.dens[e] > P.dens[m]) m = e; }
      peaks.push(m);
      b = e;
    }
    const xs = xr + AVC_HIST_GAP + ts.options().barSpacing, W = Math.max(24, Math.min(AVC_DUAL_W, ts.width() - xs - 4));
    // For hitTest (a Shift+click hides / shows the histogram): its box.
    const yT = yOf(P.lo + (b1 + 1) * P.step), yB = yOf(P.lo + b0 * P.step);
    if (yT != null && yB != null) this._geo.push({ id: C.id, x0: xs, xr: xs, hx0: xs, hx1: xs + W, hy0: Math.min(yT, yB), hy1: Math.max(yT, yB), bands: [] });
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      if (!C.noProfile) for (let b = b0; b <= b1; b++) {   // (C.noProfile, a Shift+click: the mound peak lines only)
        const ya = yOf(P.lo + (b + 1) * P.step), yb = yOf(P.lo + b * P.step);
        if (ya == null || yb == null) continue;
        const a = Math.round(ya), z = Math.max(a + 1, Math.round(yb)), t = T(b);
        if (b === pk) { ctx.fillStyle = `rgba(${AVC_DUAL_RGB},1)`; ctx.fillRect(xs, a, W, z - a); continue; }
        const hx = Math.max(0, t - 0.5) * 2 * W, lx = Math.max(0, 0.5 - t) * 2 * W;
        if (lx > 0) { ctx.fillStyle = `rgba(${AVC_DUAL_LVN},${AVC_DUAL_ALPHA[1]})`; ctx.fillRect(xs, a, lx, z - a); }
        if (hx > 0) { ctx.fillStyle = `rgba(${AVC_DUAL_RGB},${AVC_DUAL_ALPHA[0]})`; ctx.fillRect(xs, a, hx, z - a); }
      }
      for (const m of peaks) {
        const y = yOf(P.lo + (m + 0.5) * P.step);
        if (y == null) continue;
        ctx.lineWidth = m === pk ? AVC_PEAK_W : 1;
        ctx.strokeStyle = `rgba(${AVC_DUAL_RGB},${AVC_DUAL_PEAK_ALPHA[m === pk ? 1 : 0]})`;
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(xr, y); ctx.stroke();
      }
      ctx.restore();
    });
  }
}
