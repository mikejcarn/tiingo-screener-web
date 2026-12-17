/**
 * vpa.js — volume-price analysis, each bar classified by effort (volume)
 * against result (spread, body and close): the live chart's Shift+K 'vpa'
 * coloring. The same rules as the backend indicator backend/indicators/
 * indicators_list/vpa.py (its docstring has them in full) — keep the two in
 * step.
 *
 * Signals (0 none): 1 upthrust, 2 spring, 3 buying climax, 4 selling climax,
 * 5 stopping volume, 6 bullish absorption, 7 bearish absorption, 8 absorption,
 * 9 effort > result (down), 10 effort < result (down), 11 effort > result
 * (up), 12 effort < result (up), 13 no demand, 14 no supply, 15 test,
 * 16 / 17 MegaBar up / down, 18 / 19 ease of move up / down.
 * conf[i]: the signal on bar i − 1 that bar i confirms (else 0).
 * Every value at a bar uses that bar and the ones before it only.
 */

const VOL_N = 20, PCT_N = 60, ATR_N = 14, TREND_N = 10, EXT_N = 20, TREND_LONG = 20;
const HIGH_VOL = 1.2, ABS_VOL = 1.5, STOP_VOL = 1.8, LOW_VOL = 0.7, EXTREME_PCT = 0.9;
const CLIMAX_SPREAD = 1.0, WIDE = 1.5, NARROW = 0.7, SMALL_BODY = 0.3, LONG_WICK = 0.5, WICK_MIN = 0.2;
const MEGA_VOL = 1.5, MEGA_BODY = 0.6, MEGA_CLOSE = 0.75, EASE_VOL = 0.8, EASE_SPREAD = 1.2, EASE_BODY = 0.5;
const SPAN_MIN = 10;   // span-relative: no signals for this many bars after the anchor
const EFF_MORE = 1.2, EFF_LESS = 0.8, RES_LESS = 0.5, RES_MORE = 1.3, MOVE_MIN = 0.2, TREND_ATR = 1.0;

export const VPA_NAMES = ['', 'upthrust', 'spring', 'buying climax', 'selling climax', 'stopping volume',
  'bullish absorption', 'bearish absorption', 'absorption', 'effort > result (down)', 'effort < result (down)',
  'effort > result (up)', 'effort < result (up)', 'no demand', 'no supply', 'test',
  'MegaBar (up)', 'MegaBar (down)', 'ease of move (up)', 'ease of move (down)'];
export const VPA_BIAS = [0, -1, 1, -1, 1, 1, 1, -1, 0, 1, 1, -1, -1, -1, 1, 1, 1, -1, 1, -1];
const HIGH_VOL_SIGNALS = new Set([3, 4, 5, 6, 7, 8]), QUIET_SIGNALS = new Set([13, 14, 15]);

/** Each signal's color: bearish in the red / magenta family, bullish in the
 * green / teal / aqua family, neutral absorption amber; the strong reversal
 * signals the most electric, the quiet ones (no demand / supply, test) the
 * palest. */
export const VPA_RGB = ['',
  '255,0,255',    //  1 upthrust            magenta
  '57,255,20',    //  2 spring              neon green
  '255,90,40',    //  3 buying climax       orange-red
  '0,255,255',    //  4 selling climax      aqua
  '0,210,160',    //  5 stopping volume     teal
  '80,235,120',   //  6 bullish absorption  green
  '255,70,150',   //  7 bearish absorption  rose
  '255,200,0',    //  8 absorption          amber
  '100,220,255',  //  9 effort > result dn  sky
  '150,240,210',  // 10 effort < result dn  mint
  '255,150,90',   // 11 effort > result up  salmon-orange
  '255,140,200',  // 12 effort < result up  pink
  '240,130,130',  // 13 no demand           pale red
  '120,205,190',  // 14 no supply           pale teal
  '170,255,170',  // 15 test                pale green
  '0,150,255',    // 16 MegaBar up          deep blue
  '255,30,30',    // 17 MegaBar down        pure red
  '190,150,255',  // 18 ease of move up     lavender
  '255,195,80',   // 19 ease of move down   gold
];

/** { sig: Int8Array, str: Float32Array, conf: Int8Array } for the engine's bars (see vpa.py).
 * span (an anchor bar index): judge each bar against its own span instead of
 * the rolling windows — volume against the average and rank of the bars from
 * the anchor up to it, the recent high / low the highest / lowest since the
 * anchor, the longer trend the move since the anchor, the short one at most
 * TREND_N bars back but not before it — "unusual within this move" rather than
 * "unusual for this stock now". No signals for the first SPAN_MIN bars after
 * the anchor (too little to compare with). Chart only: vpa.py stays rolling. */
export function vpaSignals(e, span = null) {
  const O = e._opens, H = e._highs, L = e._lows, C = e._closes, n = C.length;
  const V = Float64Array.from(e._volumes, x => (x > 0 ? x : 0));
  const sig = new Int8Array(n), str = new Float32Array(n), conf = new Int8Array(n);
  const atr = e._getAtr(ATR_N);   // a plain ATR_N-bar mean of true range
  const clamp = x => Math.min(1, Math.max(0, x));
  const start = span != null ? Math.max(span + SPAN_MIN, ATR_N, 2)
    : Math.max(VOL_N, PCT_N, EXT_N, TREND_N + 1, TREND_LONG + 1, ATR_N, 2);
  let vsum = 0;
  for (let i = 0; i < n; i++) {
    // vsum: volume of bars i − VOL_N … i − 1 (rolling), or span … i − 1 (span).
    if (i >= start) {
      const lo = span != null ? span : i - VOL_N;
      const a = atr[i], vavg = vsum / (i - lo);
      if (a > 0 && vavg > 0) {
        let hh = -Infinity, ll = Infinity, below = 0;
        const e0 = span != null ? span : i - EXT_N, p0 = span != null ? span : i - PCT_N;
        for (let j = e0; j < i; j++) { if (H[j] > hh) hh = H[j]; if (L[j] < ll) ll = L[j]; }
        for (let j = p0; j < i; j++) if (V[j] < V[i]) below++;
        const vr = V[i] / vavg, pct = below / (i - p0), rng = H[i] - L[i], sp = rng / a;
        const clv = rng > 0 ? (C[i] - L[i]) / rng : 0.5;
        const body = rng > 0 ? Math.abs(C[i] - O[i]) / rng : 0;
        const uw = rng > 0 ? (H[i] - Math.max(O[i], C[i])) / rng : 0;
        const lw = rng > 0 ? (Math.min(O[i], C[i]) - L[i]) / rng : 0;
        const tShort = (C[i - 1] - C[span != null ? Math.max(span, i - 1 - TREND_N) : i - 1 - TREND_N]) / a;
        const tLong = (C[i - 1] - C[span != null ? span : i - 1 - TREND_LONG]) / a;
        const upTrend = tShort >= TREND_ATR, dnTrend = tShort <= -TREND_ATR;
        const upBar = C[i] > C[i - 1], dnBar = C[i] < C[i - 1];
        const quiet = V[i] < V[i - 1] && V[i] < V[i - 2];
        const mv = C[i] - C[i - 1], mvPrev = C[i - 1] - C[i - 2];
        let s = 0, k = 0;
        // The most specific first: climaxes and stopping volume before the
        // generic upthrust / spring (see vpa.py).
        if (upBar && sp >= CLIMAX_SPREAD && pct >= EXTREME_PCT && upTrend && H[i] >= hh && clv <= 0.7) { s = 3; k = (pct - EXTREME_PCT) / (1 - EXTREME_PCT); }
        else if (dnBar && sp >= CLIMAX_SPREAD && pct >= EXTREME_PCT && dnTrend && L[i] <= ll && clv >= 0.3) { s = 4; k = (pct - EXTREME_PCT) / (1 - EXTREME_PCT); }
        else if (dnBar && dnTrend && sp >= CLIMAX_SPREAD && vr >= STOP_VOL && clv >= 0.5) { s = 5; k = (vr - STOP_VOL) / STOP_VOL; }
        else if (H[i] > hh && clv <= 0.3 && vr >= HIGH_VOL) { s = 1; k = (vr - HIGH_VOL) / (STOP_VOL - HIGH_VOL); }
        else if (L[i] < ll && clv >= 0.7 && vr >= HIGH_VOL) { s = 2; k = (vr - HIGH_VOL) / (STOP_VOL - HIGH_VOL); }
        else if (vr >= MEGA_VOL && sp >= WIDE && body >= MEGA_BODY && ((C[i] > O[i] && clv >= MEGA_CLOSE) || (C[i] < O[i] && clv <= 1 - MEGA_CLOSE))) { s = C[i] > O[i] ? 16 : 17; k = (vr - MEGA_VOL) / MEGA_VOL; }
        else if (vr >= ABS_VOL && body <= SMALL_BODY && lw >= LONG_WICK && clv >= 0.6) { s = 6; k = (vr - ABS_VOL) / ABS_VOL; }
        else if (vr >= ABS_VOL && body <= SMALL_BODY && uw >= LONG_WICK && clv <= 0.4) { s = 7; k = (vr - ABS_VOL) / ABS_VOL; }
        else if (vr >= STOP_VOL && sp <= NARROW && body <= SMALL_BODY) { s = 8; k = (vr - STOP_VOL) / STOP_VOL; }
        else if (mv < 0 && mvPrev < -MOVE_MIN * a && V[i] >= EFF_MORE * V[i - 1] && -mv <= RES_LESS * -mvPrev) { s = 9; k = (V[i] / V[i - 1] - EFF_MORE) / EFF_MORE; }
        else if (mv < 0 && mvPrev < -MOVE_MIN * a && V[i] <= EFF_LESS * V[i - 1] && -mv >= RES_MORE * -mvPrev) { s = 10; k = (EFF_LESS - V[i] / V[i - 1]) / EFF_LESS; }
        else if (mv > 0 && mvPrev > MOVE_MIN * a && V[i] >= EFF_MORE * V[i - 1] && mv <= RES_LESS * mvPrev) { s = 11; k = (V[i] / V[i - 1] - EFF_MORE) / EFF_MORE; }
        else if (mv > 0 && mvPrev > MOVE_MIN * a && V[i] <= EFF_LESS * V[i - 1] && mv >= RES_MORE * mvPrev) { s = 12; k = (EFF_LESS - V[i] / V[i - 1]) / EFF_LESS; }
        else if (vr <= EASE_VOL && sp >= EASE_SPREAD && body >= EASE_BODY && ((C[i] > O[i] && clv >= 0.7) || (C[i] < O[i] && clv <= 0.3))) { s = C[i] > O[i] ? 18 : 19; k = (EASE_VOL - vr) / EASE_VOL; }
        else if (dnBar && quiet && vr < 1 && sp <= 1.0 && lw >= WICK_MIN && tLong >= TREND_ATR) { s = 14; k = 1 - V[i] / Math.max(V[i - 1], V[i - 2]); }
        else if (upBar && quiet && vr < 1 && sp <= 1.0 && uw >= WICK_MIN && tLong <= -TREND_ATR) { s = 13; k = 1 - V[i] / Math.max(V[i - 1], V[i - 2]); }
        else if (L[i] < L[i - 1] && clv >= 0.6 && vr <= LOW_VOL && sp < WIDE) { s = 15; k = (LOW_VOL - vr) / LOW_VOL; }
        if (s) { sig[i] = s; str[i] = clamp(k) * 0.75 + 0.25; }
      }
    }
    if (span != null) { if (i >= span) vsum += V[i]; }
    else { vsum += V[i]; if (i >= VOL_N) vsum -= V[i - VOL_N]; }
  }
  // Confirmations, each on the bar after its signal.
  for (let i = 1; i < n; i++) {
    const s = sig[i - 1], b = VPA_BIAS[s] || 0;
    if (!b) continue;
    if (!((b > 0 && C[i] > C[i - 1]) || (b < 0 && C[i] < C[i - 1]))) continue;
    if (HIGH_VOL_SIGNALS.has(s) && !(V[i] < V[i - 1])) continue;
    if (QUIET_SIGNALS.has(s) && !(V[i] > V[i - 1])) continue;
    conf[i] = s;
  }
  return { sig, str, conf };
}

/** One line per signal: what it means, for the hover tooltip. */
export const VPA_DESC = ['',
  'Poked above the recent high and closed near its low on above-average volume: buyers trapped above resistance.',
  'Poked below the recent low and closed near its high on above-average volume: sellers trapped below support.',
  'Up bar at a new high in an up trend on extreme volume, closing off its high: buying exhaustion.',
  'Down bar at a new low in a down trend on extreme volume, closing off its low: selling capitulation.',
  'Wide down bar on high volume in a down trend, closing in its upper half: buyers absorbing the selling.',
  'High volume, small body, long lower wick, closing high: demand absorbed the supply (down thrust / pin bar).',
  'High volume, small body, long upper wick, closing low: supply absorbed the demand.',
  'Very high volume on a small range and body: effort without result, someone soaking up the other side.',
  'Down bar on clearly more volume than the down bar before, moving less than half as far: buyers defending.',
  'Down bar moving clearly further than the one before on clearly less volume: sellers running out.',
  'Up bar on clearly more volume than the up bar before, moving less than half as far: sellers defending.',
  'Up bar moving clearly further than the one before on clearly less volume: buyers running out.',
  'Quiet up bar (less volume than the last two, below average) with an upper wick in a down trend: nobody buying.',
  'Quiet down bar (less volume than the last two, below average) with a lower wick in an up trend: nobody selling.',
  'Dipped under the previous low and closed strong on low volume: the supply has dried up.',
  'A wide up bar with a solid body on heavy volume, closing near its high: effort and result in harmony — real buying, likely to continue.',
  'A wide down bar with a solid body on heavy volume, closing near its low: effort and result in harmony — real selling, likely to continue.',
  'A wide up bar with a solid body on light volume, closing strong: price moving up easily, nothing in its way.',
  'A wide down bar with a solid body on light volume, closing weak: price falling easily, no buyers in its way.',
];

/** Bar i's measures as vpaSignals judged them (rolling windows, or span-relative
 * from anchor `span`): { vr, pct, sp, clv, body, uw, lw } — for the tooltip. */
export function vpaBarStats(e, i, span = null) {
  const O = e._opens, H = e._highs, L = e._lows, C = e._closes, V = e._volumes;
  const atr = e._getAtr(ATR_N)[i];
  const v0 = span != null ? span : i - VOL_N, p0 = span != null ? span : i - PCT_N;
  if (i < 1 || v0 < 0 || p0 < 0 || i - v0 < 1 || !(atr > 0)) return null;
  let vs = 0, below = 0;
  for (let j = v0; j < i; j++) vs += V[j] > 0 ? V[j] : 0;
  for (let j = p0; j < i; j++) if ((V[j] > 0 ? V[j] : 0) < V[i]) below++;
  const rng = H[i] - L[i];
  return {
    vr: vs > 0 ? V[i] / (vs / (i - v0)) : NaN, pct: below / (i - p0), sp: rng / atr,
    clv: rng > 0 ? (C[i] - L[i]) / rng : 0.5,
    body: rng > 0 ? Math.abs(C[i] - O[i]) / rng : 0,
  };
}


/** Draws the ChartManager's _vpaLevels — { from, to, bands: [{ lo, hi, rgb,
 * alpha }] }, the 'vpalv' / 'vpadir' colorings' liquidity vs volume levels —
 * as faint horizontal bands across the span, under the candles. */
export class VpaLevelPrimitive {
  constructor(cm) {
    this._cm = cm;
    const renderer = { draw: target => this._draw(target) };
    this._views = [{ renderer: () => renderer, zOrder: () => 'bottom' }];
  }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._request = requestUpdate; }
  detached() { this._chart = this._series = this._request = null; }
  paneViews() { return this._views; }
  update() { this._request?.(); }

  _draw(target) {
    const L = this._cm._vpaLevels;
    if (!L || !this._chart || !this._series) return;
    const ts = this._chart.timeScale();
    const x0 = ts.logicalToCoordinate(L.from), x1 = ts.logicalToCoordinate(L.to);
    if (x0 == null || x1 == null) return;
    const half = ts.options().barSpacing / 2;
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      for (const b of L.bands) {
        const ya = this._series.priceToCoordinate(b.hi), yb = this._series.priceToCoordinate(b.lo);
        if (ya == null || yb == null) continue;
        const a = Math.round(ya), z = Math.round(yb);
        if (z <= a) continue;
        ctx.fillStyle = `rgba(${b.rgb},${b.alpha.toFixed(3)})`;
        ctx.fillRect(Math.max(0, x0 - half), a, x1 - x0 + 2 * half, z - a);
      }
      ctx.restore();
    });
  }
}
