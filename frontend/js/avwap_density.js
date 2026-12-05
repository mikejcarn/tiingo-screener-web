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
 * Shift+H cycle (over the same candle): volume-weighted → equal weight → off.
 * Volume-weighted counts each aVWAP by the volume traded since its anchor (an
 * aVWAP from months ago stands for far more shares than one from yesterday,
 * and the newest ones, which sit right on the last price, would otherwise
 * make a fake peak there); equal weight counts every aVWAP the same.
 *
 * Clicking the profile (chart.js _densView) steps how it's drawn:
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

const DENS_BINS      = 120;    // price levels in the profile
const DENS_BW_ATR    = 0.25;   // smoothing width, in ATR(14) at `top`
const DENS_WIDTH     = 0.35;   // longest bar, as a share of the span's width on screen
const DENS_RGB       = '255,183,77';   // amber, the aVWAP family's color
const DENS_ALPHA     = [0.12, 0.6];    // bar opacity, thinnest … densest level
const DENS_PEAK      = 'rgba(255,240,200,0.95)';   // the line at the densest price
const DENS_PEAK_W    = 1.5;
const DENS_HEAT_ALPHA = 0.4;    // heatmap opacity at the densest level
const DENS_HEAT_HIT   = 0.05;   // heatmap levels this lit or more take clicks
const DENS_MOVE_ALPHA = 0.5;    // moving heatmap opacity at a column's densest level
const DENS_MOVE_PEAK  = 'rgba(255,215,150,0.45)';   // moving heatmap's peak line: light amber, see-through
const DENS_MOVE_PEAK_W = 1.25;
const DENS_MOVE_JUMP  = 0.4;    // peak moves more than this × ATR in one candle → line broken there
const DENS_HIT_PAD   = 4;      // px around a bar or the peak line that count as on it
const DENS_ATR       = 14;

/** The profile for anchor a as of bar top: { lo, step, dens, max, peak, n }
 * (dens per level, peak its densest level's price), or null without data. */
export function fanDensity(engine, a, top, equal) {
  const e = engine, vol0 = c => (c > 0 ? e._cumVol[c - 1] : 0), pv0 = c => (c > 0 ? e._cumPV[c - 1] : 0);
  const px = [], wt = [];
  for (let c = a; c <= top; c++) {
    const v = e._cumVol[top] - vol0(c);
    if (!(v > 0)) continue;
    px.push((e._cumPV[top] - pv0(c)) / v);
    wt.push(equal ? 1 : v);
  }
  if (!px.length) return null;
  const atr = e._getAtr(DENS_ATR)[top];
  let mn = Infinity, mx = -Infinity;
  for (const p of px) { if (p < mn) mn = p; if (p > mx) mx = p; }
  const bw = Math.max(Number.isNaN(atr) ? (mx - mn) / 20 : DENS_BW_ATR * atr, 1e-9);
  const lo = mn - 3 * bw, step = (mx - mn + 6 * bw) / DENS_BINS;
  const dens = new Float64Array(DENS_BINS);
  for (let k = 0; k < px.length; k++) {
    const b0 = Math.max(0, Math.floor((px[k] - 3 * bw - lo) / step)), b1 = Math.min(DENS_BINS - 1, Math.ceil((px[k] + 3 * bw - lo) / step));
    for (let b = b0; b <= b1; b++) {
      const d = (lo + (b + 0.5) * step - px[k]) / bw;
      dens[b] += wt[k] * Math.exp(-0.5 * d * d);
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
  return { lo, step, dens, max: dens[peak], peak: lo + (peak + 0.5 + off) * step, n: px.length };
}

/** Draws the ChartManager's _fanDens ({ a, top, equal, view }) on the candles' pane. */
export class FanDensityPrimitive {
  constructor(cm) {
    this._cm = cm;
    const renderer = { draw: target => this._draw(target) };
    this._views = [{ renderer: () => renderer, zOrder: () => 'bottom' }];
  }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._request = requestUpdate; }
  detached() { this._chart = this._series = this._request = null; }
  paneViews() { return this._views; }
  update() { this._request?.(); }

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

  _draw(target) {
    this._geo = null;
    const D = this._cm._fanDens;
    if (!D || !this._chart || !this._series) return;
    if (D.view === 'moving') { this._drawMoving(target, D); return; }
    const key = `${D.a}|${D.top}|${D.equal}`;
    if (this._key !== key || this._engine !== this._cm._engine) {
      this._engine = this._cm._engine;
      this._prof = this._engine ? fanDensity(this._engine, D.a, D.top, D.equal) : null;
      this._key = key;
    }
    const P = this._prof;
    if (!P || !(P.max > 0)) return;
    const ts = this._chart.timeScale();
    const xa = ts.logicalToCoordinate(D.a), xt = ts.logicalToCoordinate(D.top);
    if (xa == null || xt == null) return;
    const x0 = Math.max(0, xa), x1 = xt, maxLen = Math.max(20, (x1 - xa) * DENS_WIDTH);
    if (x1 < 0) return;
    const rows = [];
    for (let b = 0; b < P.dens.length; b++) {
      const t = P.dens[b] / P.max;
      if (t < 0.01) continue;
      const ya = this._series.priceToCoordinate(P.lo + b * P.step), yb = this._series.priceToCoordinate(P.lo + (b + 1) * P.step);
      if (ya == null || yb == null) continue;
      rows.push({ y0: Math.min(ya, yb), y1: Math.max(ya, yb), len: t * maxLen, t });
    }
    const peakY = this._series.priceToCoordinate(P.peak);
    this._geo = { x0, x1, rows, peakY: peakY ?? -1e9, peak: P.peak, equal: D.equal, heat: D.view === 'heat' };
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      for (const r of rows) {
        if (D.view === 'heat') {
          // Heatmap: each level a band across the whole span, brighter the
          // denser, faint enough for the candles to read through.
          ctx.fillStyle = `rgba(${DENS_RGB},${(DENS_HEAT_ALPHA * r.t).toFixed(3)})`;
          // Whole-pixel edges, so neighboring levels meet without seams.
          const ya = Math.round(r.y0), yb = Math.round(r.y1);
          if (yb > ya) ctx.fillRect(x0, ya, x1 - x0, yb - ya);
        } else {
          ctx.fillStyle = `rgba(${DENS_RGB},${(DENS_ALPHA[0] + (DENS_ALPHA[1] - DENS_ALPHA[0]) * r.t).toFixed(3)})`;
          // A hair of gap between levels, so the bars read as a histogram.
          ctx.fillRect(x0, r.y0, r.len, Math.max(1, r.y1 - r.y0 - 0.5));
        }
      }
      if (peakY != null) {
        ctx.strokeStyle = DENS_PEAK;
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
    const ckey = `${D.a}|${D.equal}`;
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
        if (P === undefined) { P = fanDensity(e, D.a, t, D.equal); this._colCache.set(t, P); }
        const x = ts.logicalToCoordinate(t);
        if (!P || !(P.max > 0) || x == null) continue;
        const xl = Math.round(x - half), xr = Math.round(x + half);
        let yTop = Infinity, yBot = -Infinity;
        for (let b = 0; b < P.dens.length; b++) {
          const v = P.dens[b] / P.max;
          if (v < 0.03) continue;
          const ya = Math.round(toY(P.lo + (b + 1) * P.step)), yb = Math.round(toY(P.lo + b * P.step));
          if (!(yb > ya)) continue;
          ctx.fillStyle = `rgba(${DENS_RGB},${(DENS_MOVE_ALPHA * v).toFixed(3)})`;
          ctx.fillRect(xl, ya, Math.max(1, xr - xl), yb - ya);
          if (ya < yTop) yTop = ya;
          if (yb > yBot) yBot = yb;
        }
        cols.push({ t, x, yTop, yBot });
        peaks.push([x, toY(P.peak), P.peak, t]);
      }
      // The densest price at each candle, joined — softly, so it blends into
      // the heatmap — and broken where it jumps to another cluster (more than
      // DENS_MOVE_JUMP × ATR from one candle to the next) instead of drawing
      // the jump.
      this._movingPeaks = peaks.map(([x, y, p, t]) => [t, p]);   // for checks
      const atr = e._getAtr(DENS_ATR);
      ctx.strokeStyle = DENS_MOVE_PEAK;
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
}
