/**
 * avwap_density.js — aVWAP density profile (Shift+H, chart.js toggleDensityAtX).
 *
 * Take an aVWAP anchored at every candle from the anchor to `top`, and look at
 * where each one is priced at `top`. Each aVWAP is the average cost of everyone
 * who traded from its candle on, so where many of them bunch up, many groups
 * of buyers share about the same cost: a level that tends to act as support or
 * resistance.
 *
 * The profile is a smoothed histogram of those prices (a Gaussian bump of
 * width DENS_BW_ATR × ATR(14) per aVWAP, summed on DENS_BINS price levels),
 * drawn like the '<' volume profile: bars from the anchor candle to the right,
 * longest at the densest price, with that peak marked by a line across the
 * span. It's a snapshot as of `top`, so replay never peeks ahead.
 *
 * Several can be shown at once, each from its own candle. Shift+H over a new
 * candle adds one; over a profile's own candle steps that one:
 * volume-weighted → equal weight → high / low pair → off.
 *
 * The high / low pair: two profiles in place of the one, anchored at the
 * highest-high candle (red, the top one) and the lowest-low candle (teal, the
 * bottom one) since the profile's own candle — as of `top`, so they move to a
 * new extreme when price makes one. Where the two cost clusters sit, and how
 * they close in on or pull away from each other over time (the moving
 * heatmap), is the aVWAP pinch seen as densities. Both volume-weighted, and
 * a click on either steps both views.
 *
 * The comparable pair (the next press): the same two, but on one scale so
 * they can be compared though one half usually holds far more volume and a
 * shorter span — each level as a share of its own half's total, both against
 * the larger of the two biggest shares, both with the same longest bar. A
 * longer bar then means that half's costs are packed more tightly there,
 * whichever half is bigger. (The moving heatmap scales every column to its
 * own peak in any case.)
 *
 * Legs (the press after): the move split into two legs that share no
 * candle — from the earlier extreme to the later one (its aVWAPs priced at
 * that later extreme, so its costs as the leg ended), then from the later
 * extreme to now — each in the color of the extreme it starts from. Drawn on
 * a true volume scale (each profile's mass made its leg's volume, both
 * against one peak), so a leg with half the volume looks half the size; a
 * label gives the newer leg's volume as a multiple of the older one's and how
 * much their price distributions overlap (0–100%). Similar volume and a big
 * overlap: the second leg is trading back through the first one's costs;
 * similar volume and little overlap: it has built new value away from them.
 *
 * Direction (the press after): the single volume-weighted profile again,
 * split by where its aVWAPs are heading — each one rising, falling or flat
 * by its slope over the last DENS_DIR_BARS bars (in ATR per bar, flat under
 * DENS_DIR_FLAT). Bars stack the falling part (red) and the rising part
 * (teal) at each level; the heatmaps color each level from teal (all rising)
 * through grey (mixed: aVWAPs going both ways, crossing — disorder) to red
 * (all falling). Color is direction and steepness together (rampRgb):
 * rising grey → teal → neon green, falling grey → red → magenta, by the
 * weighted mean |slope|. Bars: each part on its own ramp; heatmaps: each
 * level by its net slope, so where rising and falling aVWAPs cancel out
 * (disorder) it's grey, as flat ones are.
 * Volume-weighted counts each aVWAP by the volume traded since its anchor (an
 * aVWAP from months ago stands for far more shares than one from yesterday,
 * and the newest ones, which sit right on the last price, would otherwise
 * make a fake peak there); equal weight counts every aVWAP the same.
 *
 * The anchor's own aVWAP is drawn too, so the clusters read against it: in
 * the bars and the heatmap as a dotted beige level across the span (its value
 * as of `top`); in the moving heatmap as a faint dashed line over time (each
 * candle's column with the aVWAP as of that candle).
 *
 * Clicking a profile steps how it's drawn (its own view, chart.js _densities):
 *   bars    the profile as of `top`, as above;
 *   heat    the same profile as a heatmap: each price level a band across the
 *           whole span, brighter the denser;
 *   moving  a moving heatmap: one column per candle t from the anchor, holding
 *           the profile as it stood at t (the aVWAPs from the anchor up to t,
 *           priced at t), each column scaled to its own densest level, with
 *           the densest price joined into a soft line (broken where it jumps
 *           to another cluster) — how the clusters formed,
 *           drifted and broke up. Columns are computed once and kept, since
 *           a column never changes after its candle.
 */

const DENS_BINS      = 240;    // price levels in the profile (fine enough for DENS_BW_ATR)
const DENS_BW_ATR    = 0.1;    // smoothing width, in ATR(14) at `top` (0.25 tried: smoother, merged nearby clusters)
const DENS_WIDTH     = 0.35;   // longest bar, as a share of the span's width on screen
const DENS_RGB       = '255,183,77';   // amber, the aVWAP family's color
const DENS_ALPHA     = [0.12, 0.6];    // bar opacity, thinnest … densest level
const DENS_PEAK      = 'rgba(255,215,150,0.75)';   // the line at the densest price: beige, the profile's own hue
const DENS_PEAK_W    = 1.5;
const DENS_HEAT_ALPHA = 0.4;    // heatmap opacity at the densest level
const DENS_HEAT_HIT   = 0.05;   // heatmap levels this lit or more take clicks
const DENS_MOVE_ALPHA = 0.5;    // moving heatmap opacity at a column's densest level
const DENS_MOVE_PEAK  = 'rgba(255,215,150,0.45)';   // moving heatmap's peak line: light amber, see-through
const DENS_MOVE_PEAK_W = 1.25;
const DENS_MOVE_JUMP  = 0.4;    // peak moves more than this × ATR in one candle → line broken there
const DENS_AVWAP     = 'rgba(255,235,205,0.3)';   // moving heatmap: the anchor's aVWAP over time, thin, dashed
const DENS_AVWAP_LEVEL = 'rgba(255,215,150,0.55)'; // bars / heatmap: its level as of `top` — the peak line's beige, a bit dimmer, dotted
const DENS_AVWAP_DOTS  = [1, 3];
const DENS_AVWAP_W   = 1;
const DENS_AVWAP_DASH = [4, 3];
const DENS_LEG_LABEL  = 'rgba(220,220,220,0.75)';   // the legs pair's numbers
const DENS_DIR_BARS   = 5;      // direction view: an aVWAP's slope over this many bars…
const DENS_DIR_FLAT   = 0.02;   // …under this many ATR per bar counts as flat (half each way)
const DENS_DIR_RAMP   = {          // direction view: grey → color → electric, by steepness
  up:   ['150,150,150', '38,166,154', '57,255,20'],    // teal → neon green
  down: ['150,150,150', '239,83,80', '255,0,255'],     // red → magenta
};
const DENS_DIR_STEEP  = 0.08;   // steepness: mean |slope| (ATR per bar) at which a level is fully bright (volume-weighted slopes run ~0.01–0.1; 0.25 left everything dark)
const DENS_HIT_PAD   = 4;      // px around a bar or the peak line that count as on it
const DENS_ATR       = 14;

/** The profile for anchor a as of bar top: { lo, step, dens, max, peak, n }
 * (dens per level, peak its densest level's price), or null without data. */
export function fanDensity(engine, a, top, equal, dir = false) {
  const e = engine, vol0 = c => (c > 0 ? e._cumVol[c - 1] : 0), pv0 = c => (c > 0 ? e._cumPV[c - 1] : 0);
  const atr = e._getAtr(DENS_ATR)[top];
  const px = [], wt = [], up = [], steep = [];
  for (let c = a; c <= top; c++) {
    const v = e._cumVol[top] - vol0(c);
    if (!(v > 0)) continue;
    const p = (e._cumPV[top] - pv0(c)) / v;
    px.push(p);
    wt.push(equal ? 1 : v);
    if (dir) {
      // Direction (see DENS_DIR_*): its slope over the last bars, in ATR per
      // bar → 1 rising, 0 falling, ½ flat (or too new to tell).
      const j = Math.max(c, top - DENS_DIR_BARS), vj = e._cumVol[j] - vol0(c);
      const pj = vj > 0 ? (e._cumPV[j] - pv0(c)) / vj : p, k = top - j;
      const sl = k > 0 && atr > 0 ? (p - pj) / k / atr : 0;
      up.push(Math.abs(sl) < DENS_DIR_FLAT ? 0.5 : sl > 0 ? 1 : 0);
      steep.push(Math.abs(sl));
    }
  }
  if (!px.length) return null;
  let mn = Infinity, mx = -Infinity;
  for (const p of px) { if (p < mn) mn = p; if (p > mx) mx = p; }
  const bw = Math.max(Number.isNaN(atr) ? (mx - mn) / 20 : DENS_BW_ATR * atr, 1e-9);
  const lo = mn - 3 * bw, step = (mx - mn + 6 * bw) / DENS_BINS;
  const dens = new Float64Array(DENS_BINS), densUp = dir ? new Float64Array(DENS_BINS) : null;
  // Steepness, weighted like the density: Σ weight × |slope| of the rising
  // part and of the falling part, per level.
  const slUp = dir ? new Float64Array(DENS_BINS) : null, slDn = dir ? new Float64Array(DENS_BINS) : null;
  for (let k = 0; k < px.length; k++) {
    const b0 = Math.max(0, Math.floor((px[k] - 3 * bw - lo) / step)), b1 = Math.min(DENS_BINS - 1, Math.ceil((px[k] + 3 * bw - lo) / step));
    for (let b = b0; b <= b1; b++) {
      const d = (lo + (b + 0.5) * step - px[k]) / bw, w = wt[k] * Math.exp(-0.5 * d * d);
      dens[b] += w;
      if (densUp) { densUp[b] += w * up[k]; slUp[b] += w * up[k] * steep[k]; slDn[b] += w * (1 - up[k]) * steep[k]; }
    }
  }
  let peak = 0;
  for (let b = 1; b < DENS_BINS; b++) if (dens[b] > dens[peak]) peak = b;
  // Between levels: the top of a parabola through the densest level and its
  // two neighbors, so the peak moves smoothly instead of in level-sized steps.
  let off = 0;
  if (peak > 0 && peak < DENS_BINS - 1) {
    const l = dens[peak - 1], c = dens[peak], r = dens[peak + 1], den = l - 2 * c + r;
    if (den < 0) off = Math.max(-0.5, Math.min(0.5, 0.5 * (l - r) / den));
  }
  let sum = 0;
  for (const d of dens) sum += d;
  // Direction: each level's rising share (densUp / dens) — the rest falling.
  return { lo, step, dens, densUp, slUp, slDn, max: dens[peak], sum, peak: lo + (peak + 0.5 + off) * step, n: px.length };
}

/** Direction view color: steepness k (0..1) along its direction's ramp —
 * rising grey → teal → neon green, falling grey → red → magenta (the σ-zone
 * colors) — so a flat level is grey and the steepest the most electric. */
function rampRgb(rising, k) {
  const [g, mid, end] = (rising ? DENS_DIR_RAMP.up : DENS_DIR_RAMP.down).map(c => c.split(',').map(Number));
  const [p, q, t] = k <= 0.5 ? [g, mid, k / 0.5] : [mid, end, (k - 0.5) / 0.5];
  return p.map((x, i) => Math.round(x + (q[i] - x) * t)).join(',');
}

/** A level's heatmap color from its net slope (rising minus falling
 * steepness, weighted, ATR per bar): where rising and falling aVWAPs cancel
 * out it's grey, as flat ones are — contested or idle ground. */
function netRgb(slUp, slDn, dens) {
  const net = dens > 0 ? (slUp - slDn) / dens : 0;
  return rampRgb(net >= 0, steepK(Math.abs(net)));
}

/** Steepness 0..1 from a mean |slope| in ATR per bar (√, full at
 * DENS_DIR_STEEP). */
function steepK(sl) { return Math.sqrt(Math.min(1, sl / DENS_DIR_STEEP)); }

/** The colors a profile draws in: the amber family, or (a high / low pair,
 * D.rgb) its own red or teal throughout. */
function densColors(D) {
  if (!D.rgb) return { rgb: DENS_RGB, peak: DENS_PEAK, level: DENS_AVWAP_LEVEL, movePeak: DENS_MOVE_PEAK, avwap: DENS_AVWAP };
  return { rgb: D.rgb, peak: `rgba(${D.rgb},0.9)`, level: `rgba(${D.rgb},0.6)`, movePeak: `rgba(${D.rgb},0.6)`, avwap: `rgba(${D.rgb},0.4)` };
}

/** One Shift+H profile's drawing and its caches (FanDensityPrimitive keeps
 * one per profile). */
class DensityView {
  constructor(prim) { this._prim = prim; }
  get _chart() { return this._prim._chart; }
  get _series() { return this._prim._series; }
  get _cm() { return this._prim._cm; }

  /** Whether chart-local (x, y) is on the profile as last drawn: on a bar or the peak line. */
  hitTest(x, y) {
    const g = this._geo;
    if (!g) return false;
    if (Math.abs(y - g.peakY) <= DENS_HIT_PAD && x >= g.x0 - DENS_HIT_PAD && x <= g.x1 + DENS_HIT_PAD) return true;
    // Moving heatmap: in the nearest column, between its lowest and highest lit level.
    if (g.moving) {
      let best = null;
      for (const c of g.cols) if (!best || Math.abs(c.x - x) < Math.abs(best.x - x)) best = c;
      return !!best && Math.abs(best.x - x) <= Math.max(DENS_HIT_PAD, g.half) && y >= best.yTop - DENS_HIT_PAD && y <= best.yBot + DENS_HIT_PAD;
    }
    // Heatmap: anywhere across the span on a level that's visibly lit.
    if (g.heat) return x >= g.x0 && x <= g.x1 && g.rows.some(r => r.t >= DENS_HEAT_HIT && y >= r.y0 - 1 && y <= r.y1 + 1);
    return g.rows.some(r => y >= r.y0 - 1 && y <= r.y1 + 1 && x >= g.x0 - DENS_HIT_PAD && x <= g.x0 + r.len + DENS_HIT_PAD);
  }

  /** The profile as of D.top (cached). */
  prof(D) {
    const key = `${D.a}|${D.top}|${D.equal}|${!!D.dir}`;
    if (this._key !== key || this._engine !== this._cm._engine) {
      this._engine = this._cm._engine;
      this._prof = this._engine ? fanDensity(this._engine, D.a, D.top, D.equal, !!D.dir) : null;
      this._key = key;
    }
    return this._prof;
  }

  _draw(target, D) {
    this._geo = null;
    if (!D || !this._chart || !this._series) return;
    const C = densColors(D);
    if (D.view === 'moving') { this._drawMoving(target, D); return; }
    const P = this.prof(D);
    if (!P || !(P.max > 0)) return;
    const ts = this._chart.timeScale();
    const xa = ts.logicalToCoordinate(D.a), xt = ts.logicalToCoordinate(D.top);
    if (xa == null || xt == null) return;
    // A comparable pair (D.common): both halves on one scale — each level as
    // a share of its own half's total, against the larger of the two halves'
    // biggest shares, and the same longest-bar length.
    const x0 = Math.max(0, xa), x1 = xt, maxLen = D.common ? D.common.len : Math.max(20, (x1 - xa) * DENS_WIDTH);
    // Legs (D.common.abs): true volume — each profile's mass made its leg's
    // volume (its aVWAP weights count each bar's volume many times over),
    // then both against the larger of the two peaks.
    const scale = D.common?.abs ? D.legVol / P.sum / D.common.max
      : D.common ? 1 / (P.sum * D.common.share) : 1 / P.max;
    if (x1 < 0) return;
    const rows = [];
    for (let b = 0; b < P.dens.length; b++) {
      const t = P.dens[b] * scale;
      if (t < 0.01) continue;
      const ya = this._series.priceToCoordinate(P.lo + b * P.step), yb = this._series.priceToCoordinate(P.lo + (b + 1) * P.step);
      if (ya == null || yb == null) continue;
      const du = P.densUp ? P.densUp[b] : 0, dd = P.densUp ? P.dens[b] - du : 0;
      rows.push({ y0: Math.min(ya, yb), y1: Math.max(ya, yb), len: t * maxLen, t, u: P.densUp ? du / P.dens[b] : null,
        kUp: P.densUp ? steepK(du > 0 ? P.slUp[b] / du : 0) : 0, kDn: P.densUp ? steepK(dd > 0 ? P.slDn[b] / dd : 0) : 0,
        net: P.densUp ? netRgb(P.slUp[b], P.slDn[b], P.dens[b]) : null });
    }
    const peakY = this._series.priceToCoordinate(P.peak);
    this._geo = { x0, x1, rows, peakY: peakY ?? -1e9, peak: P.peak, equal: D.equal, heat: D.view === 'heat' };
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      for (const r of rows) {
        if (r.u != null && D.view !== 'heat') {
          // Direction, bars: falling (red) then rising (teal), stacked.
          // Each part along its ramp by its own aVWAPs' steepness (rampRgb).
          const h = Math.max(1, r.y1 - r.y0 - 0.5), a = (DENS_ALPHA[0] + (DENS_ALPHA[1] - DENS_ALPHA[0]) * r.t).toFixed(3);
          const lu = r.len * r.u;
          ctx.fillStyle = `rgba(${rampRgb(false, r.kDn)},${a})`; ctx.fillRect(x0, r.y0, r.len - lu, h);
          ctx.fillStyle = `rgba(${rampRgb(true, r.kUp)},${a})`; ctx.fillRect(x0 + r.len - lu, r.y0, lu, h);
          continue;
        }
        if (D.view === 'heat') {
          // Heatmap: each level a band across the whole span, brighter the
          // denser, faint enough for the candles to read through.
          ctx.fillStyle = `rgba(${r.net ?? C.rgb},${(DENS_HEAT_ALPHA * r.t).toFixed(3)})`;
          // Whole-pixel edges, so neighboring levels meet without seams.
          const ya = Math.round(r.y0), yb = Math.round(r.y1);
          if (yb > ya) ctx.fillRect(x0, ya, x1 - x0, yb - ya);
        } else {
          ctx.fillStyle = `rgba(${C.rgb},${(DENS_ALPHA[0] + (DENS_ALPHA[1] - DENS_ALPHA[0]) * r.t).toFixed(3)})`;
          // A hair of gap between levels, so the bars read as a histogram.
          ctx.fillRect(x0, r.y0, r.len, Math.max(1, r.y1 - r.y0 - 0.5));
        }
      }
      // The anchor's aVWAP as of `top`: a dotted beige level across the span.
      const pv0 = D.a > 0 ? this._engine._cumPV[D.a - 1] : 0, v0 = D.a > 0 ? this._engine._cumVol[D.a - 1] : 0;
      const vv = this._engine._cumVol[D.top] - v0;
      const avY = vv > 0 ? this._series.priceToCoordinate((this._engine._cumPV[D.top] - pv0) / vv) : null;
      this._avwapLevel = vv > 0 ? (this._engine._cumPV[D.top] - pv0) / vv : null;   // for checks
      if (avY != null) {
        ctx.save();
        ctx.strokeStyle = C.level;
        ctx.lineWidth = 1.25;
        ctx.setLineDash(DENS_AVWAP_DOTS);
        ctx.beginPath(); ctx.moveTo(x0, avY); ctx.lineTo(x1, avY); ctx.stroke();
        ctx.restore();
      }
      if (peakY != null) {
        ctx.strokeStyle = C.peak;
        ctx.lineWidth = DENS_PEAK_W;
        ctx.beginPath(); ctx.moveTo(x0, peakY); ctx.lineTo(x1, peakY); ctx.stroke();
      }
      ctx.restore();
    });
  }

  /** The moving heatmap (see the header): one column per visible candle. */
  _drawMoving(target, D) {
    const e = this._cm._engine;
    if (!e) return;
    const C = densColors(D);
    const ckey = `${D.a}|${D.equal}|${!!D.dir}`;
    if (this._colKey !== ckey || this._colEngine !== e) { this._colKey = ckey; this._colEngine = e; this._colCache = new Map(); }
    const ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    const from = Math.max(D.a, Math.floor(range.from) - 1), to = Math.min(D.top, Math.ceil(range.to) + 1);
    if (to < from) return;
    // Linear price scale: price → y is a straight line; others use the API.
    let toY = p => this._series.priceToCoordinate(p);
    if ((this._series.priceScale().options().mode ?? 0) === 0) {
      const y1 = this._series.priceToCoordinate(1), y2 = this._series.priceToCoordinate(2);
      if (y1 != null && y2 != null) { const k = y2 - y1, c = y1 - k; toY = p => c + k * p; }
    }
    const half = ts.options().barSpacing / 2, cols = [];
    this._geo = { moving: true, cols, half };
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      const peaks = [];
      for (let t = from; t <= to; t++) {
        let P = this._colCache.get(t);
        if (P === undefined) { P = fanDensity(e, D.a, t, D.equal, !!D.dir); this._colCache.set(t, P); }
        const x = ts.logicalToCoordinate(t);
        if (!P || !(P.max > 0) || x == null) continue;
        const xl = Math.round(x - half), xr = Math.round(x + half);
        let yTop = Infinity, yBot = -Infinity;
        for (let b = 0; b < P.dens.length; b++) {
          const v = P.dens[b] / P.max;
          if (v < 0.03) continue;
          const ya = Math.round(toY(P.lo + (b + 1) * P.step)), yb = Math.round(toY(P.lo + b * P.step));
          if (!(yb > ya)) continue;
          ctx.fillStyle = `rgba(${P.densUp ? netRgb(P.slUp[b], P.slDn[b], P.dens[b]) : C.rgb},${(DENS_MOVE_ALPHA * v).toFixed(3)})`;
          ctx.fillRect(xl, ya, Math.max(1, xr - xl), yb - ya);
          if (ya < yTop) yTop = ya;
          if (yb > yBot) yBot = yb;
        }
        cols.push({ t, x, yTop, yBot });
        peaks.push([x, toY(P.peak), P.peak, t]);
      }
      this._drawAvwap(ctx, D, toY);
      // The densest price at each candle, joined — softly, so it blends into
      // the heatmap — and broken where it jumps to another cluster (more than
      // DENS_MOVE_JUMP × ATR from one candle to the next) instead of drawing
      // the jump.
      this._movingPeaks = peaks.map(([x, y, p, t]) => [t, p]);   // for checks
      const atr = e._getAtr(DENS_ATR);
      ctx.strokeStyle = C.movePeak;
      ctx.lineWidth = DENS_MOVE_PEAK_W;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      this._movingBreaks = 0;          // for checks
      peaks.forEach(([x, y, p, t], k) => {
        const prev = peaks[k - 1];
        const jump = prev && (prev[3] !== t - 1 || Math.abs(p - prev[2]) > DENS_MOVE_JUMP * (Number.isNaN(atr[t]) ? Infinity : atr[t]));
        if (!prev || jump) { ctx.moveTo(x, y); if (jump) this._movingBreaks++; } else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.restore();
    });
  }

  /** The moving heatmap's aVWAP: the anchor's own, from the anchor to `top`,
   * thin, dashed and faint, under the peak line. */
  _drawAvwap(ctx, D, toY) {
    const e = this._cm._engine, ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!e || !range) return;
    const from = Math.max(D.a, Math.floor(range.from) - 1), to = Math.min(D.top, Math.ceil(range.to) + 1);
    const pv0 = D.a > 0 ? e._cumPV[D.a - 1] : 0, v0 = D.a > 0 ? e._cumVol[D.a - 1] : 0;
    this._avwapPts = [];               // [bar, price], as drawn — for checks
    ctx.save();
    ctx.strokeStyle = densColors(D).avwap;
    ctx.lineWidth = DENS_AVWAP_W;
    ctx.setLineDash(DENS_AVWAP_DASH);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let pen = false;
    for (let i = from; i <= to; i++) {
      const v = e._cumVol[i] - v0, x = ts.logicalToCoordinate(i);
      const p = v > 0 ? (e._cumPV[i] - pv0) / v : NaN, y = !Number.isNaN(p) && x != null ? toY(p) : null;
      if (y == null) { pen = false; continue; }
      this._avwapPts.push([i, p]);
      if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
    }
    ctx.stroke();
    ctx.restore();
  }
}

/** Draws the ChartManager's Shift+H profiles (_fanDensList: [{ id, a, top,
 * equal, view }], oldest first) on the candles' pane. */
export class FanDensityPrimitive {
  constructor(cm) {
    this._cm = cm;
    this._byId = new Map();            // profile id → DensityView
    const renderer = { draw: target => this._draw(target) };
    this._views = [{ renderer: () => renderer, zOrder: () => 'bottom' }];
  }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._request = requestUpdate; }
  detached() { this._chart = this._series = this._request = null; }
  paneViews() { return this._views; }
  update() { this._request?.(); }

  /** The id of the profile at chart-local (x, y) as last drawn (the newest
   * where several overlap), or null. */
  hitTest(x, y) {
    const list = this._cm._fanDensList ?? [];
    for (let k = list.length - 1; k >= 0; k--) if (this._byId.get(list[k].id)?.hitTest(x, y)) return list[k].id;
    return null;
  }

  /** A profile's view, for checks. */
  view(id) { return this._byId.get(id) ?? null; }

  _draw(target) {
    const list = this._cm._fanDensList ?? [];
    const live = new Set(list.map(D => D.id));
    for (const id of [...this._byId.keys()]) if (!live.has(id)) this._byId.delete(id);
    const viewOf = D => { let v = this._byId.get(D.id); if (!v) this._byId.set(D.id, v = new DensityView(this)); return v; };
    // Comparable pairs (D.comparable): the two halves' common scale.
    const common = new Map();
    const ts = this._chart?.timeScale();
    for (const D of list) {
      if (!D.comparable || !ts) continue;
      const P = viewOf(D).prof(D);
      const xa = ts.logicalToCoordinate(D.a), xt = ts.logicalToCoordinate(D.top);
      const c = common.get(D.parent) ?? { share: 0, len: 20 };
      if (P && P.sum > 0) c.share = Math.max(c.share, P.max / P.sum);
      if (xa != null && xt != null) c.len = Math.max(c.len, (xt - xa) * DENS_WIDTH);
      common.set(D.parent, c);
    }
    // Legs (D.legs): true volume scale, and how the two compare (legStats).
    const legs = new Map();
    const e = this._cm._engine;
    for (const D of list) {
      if (!D.legs || !ts || !e) continue;
      const P = viewOf(D).prof(D);
      const vol = e._cumVol[D.top] - (D.a > 0 ? e._cumVol[D.a - 1] : 0);
      const xa = ts.logicalToCoordinate(D.a), xt = ts.logicalToCoordinate(D.top);
      const g = legs.get(D.parent) ?? { abs: true, max: 0, len: 20, parts: [] };
      if (P && P.sum > 0) { g.max = Math.max(g.max, P.max * vol / P.sum); g.parts.push({ D, P, vol }); }
      if (xa != null && xt != null) g.len = Math.max(g.len, (xt - xa) * DENS_WIDTH);
      legs.set(D.parent, g);
    }
    this.legStats = {};                // parent id → { ratio, overlap }, for checks
    for (const D of list) {
      const c = D.comparable ? common.get(D.parent) : null;
      const g = D.legs ? legs.get(D.parent) : null;
      if (g && g.max > 0) {
        const part = g.parts.find(q => q.D.id === D.id);
        if (part) { viewOf(D)._draw(target, { ...D, common: g, legVol: part.vol }); continue; }
      }
      viewOf(D)._draw(target, c && c.share > 0 ? { ...D, common: c } : D);
    }
    // Each legs pair's numbers: the newer leg's volume as a multiple of the
    // older one's, and how much their price distributions overlap (the shared
    // area of the two, each as shares of its own volume: 0–100%).
    for (const [pid, g] of legs) {
      if (g.parts.length !== 2) continue;
      const [A, B] = [...g.parts].sort((p, q) => p.D.a - q.D.a);
      const ratio = A.vol > 0 ? B.vol / A.vol : NaN;
      const lo = Math.min(A.P.lo, B.P.lo), hi = Math.max(A.P.lo + A.P.step * A.P.dens.length, B.P.lo + B.P.step * B.P.dens.length);
      const pdf = (P, x) => { const k = Math.floor((x - P.lo) / P.step); return k >= 0 && k < P.dens.length ? P.dens[k] / P.sum / P.step : 0; };
      const n = 600, dx = (hi - lo) / n;
      let ov = 0;
      for (let i = 0; i < n; i++) { const x = lo + (i + 0.5) * dx; ov += Math.min(pdf(A.P, x), pdf(B.P, x)) * dx; }
      this.legStats[pid] = { ratio, overlap: ov };
      // A small, faint label above the newer leg's profile.
      const geo = this._byId.get(B.D.id)?._geo;
      if (!geo?.rows?.length || !Number.isFinite(ratio)) continue;
      const yTop = Math.min(...geo.rows.map(r => r.y0));
      target.useMediaCoordinateSpace(({ context: ctx }) => {
        ctx.save();
        ctx.font = '11px sans-serif';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = DENS_LEG_LABEL;
        ctx.fillText(`vol ${ratio.toFixed(2)}× · overlap ${Math.round(ov * 100)}%`, geo.x0 + 4, yTop - 4);
        ctx.restore();
      });
    }
    // Profiles not revealed yet (anchor past the current bar) draw nothing.
    for (const id of this._byId.keys()) if (!list.some(D => D.id === id && D.top >= D.a)) this._byId.get(id)._geo = null;
  }
}
