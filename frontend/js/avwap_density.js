/**
 * avwap_density.js — aVWAP density profile (Alt+H, chart.js toggleDensityAtX).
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
 * Several can be shown at once, each from its own candle. Alt+H over a new
 * candle adds one; over a profile's own candle steps that one:
 * equal weight → volume-weighted → direction → pair direction → high / low
 * pair → comparable pair → legs → off.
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
 * Direction (the third press, after equal weight and volume-weighted): the
 * plain (equal-weight) profile — every aVWAP counting once, so its levels
 * stay as clear as the first press's —
 * split by where its aVWAPs are heading — each one rising, falling or flat
 * by its slope over the last DENS_DIR_BARS bars (in ATR per bar, flat under
 * DENS_DIR_FLAT). Bars stack the falling part (red) and the rising part
 * (teal) at each level; the heatmaps color each level from teal (all rising)
 * through grey (mixed: aVWAPs going both ways, crossing — disorder) to red
 * (all falling). Color is direction and steepness together (rampRgb):
 * rising grey → teal → neon green, falling grey → red → magenta, by the
 * weighted mean |slope|. Bars: a butterfly — rising to the right of a centre
 * line, falling to the left, so direction is position, length is amount and
 * color only steepness; bars both ways at one price are aVWAPs crossing.
 * The butterfly's first view is static — centred on the anchor candle, a
 * fixed size — and a click floats it (sized with the span, as the other
 * profiles) before the heatmaps.
 * Heatmaps: each level by its net slope at a steady strength (dirHeatAlpha),
 * so where rising and falling aVWAPs cancel out it's grey, as flat ones are.
 *
 * Pair direction (the press after): the same, for the high / low pair's two
 * fans — a butterfly from the highest-high candle and one from the lowest-low
 * candle, each on its plain distribution, told apart by position and by
 * their centre and peak lines in the half's red / teal (the bars keep the
 * direction ramps). The pinch with orientation: is the high's group still
 * falling into the low's rising one, and where do their densities meet.
 *
 * Shift+H, the pinch (chart.js _fanPinches), from the candle under the mouse:
 * the same two butterflies at the highest high and lowest low since it
 * (static, plain distributions, their density POCs from each extreme to now),
 * plus the normal volume
 * profile over both legs — where the volume actually traded — drawn from
 * the current candle rightward, into the empty space past it, with its POC
 * line (_drawPinchVp). It opens on the three levels: the two density POCs and the volume profile
 * with its POC — the distributions there as three thin vertical
 * strips right of the current candle (_drawPinchStrips) instead of wide
 * histograms, so fewer candles are covered — with every aVWAP of both
 * groups drawn ('avwaps', _drawPinchAvwaps); a click ('anchors')
 * puts each group's strip on its own extreme candle instead
 * (_drawAnchorStrips) and the volume profile back as bars. Further Shift+H presses step the volume profile's
 * mode (F.vp, _pinchVpBar): purple / orange (the '<' profile's 'both': each
 * level's volume against half the POC's, orange above, indigo below, faint),
 * then its orange side alone, then liquidity vs volume (the '<' profile's 7th mode). The density POCs take the color of the direction
 * that dominates at their price (pinchPocStyle) — the more recent
 * extreme's dashed, the older one's solid.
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
const DENS_BFLY_HALF  = 90;     // direction butterfly, static view: px a side
const DENS_DIR_BAR_ALPHA = 0.75;  // direction butterfly bars
const DENS_DIR_AXIS   = 'rgba(200,200,200,0.35)';   // its centre line
const DENS_DIR_HEAT_FULL = 0.2;   // direction moving heatmap: full strength at this share of the densest level
const DENS_DIR_STATIC_ALPHA = 0.3;  // direction heatmap (static): softer, so the span isn't one solid slab…
const DENS_DIR_STATIC_FULL  = 0.5;  // …and full only from half the densest level up
const DENS_DIR_STEEP  = 0.08;   // steepness: mean |slope| (ATR per bar) at which a level is fully bright (volume-weighted slopes run ~0.01–0.1; 0.25 left everything dark)
const DENS_PINCH_VP_BINS  = 80;              // Shift+H pinch: the volume profile's price levels…
const DENS_PINCH_VP_WIDTH = 0.25;            // …its longest bar, as a share of the span (at most DENS_PINCH_VP_MAX_PX)…
const DENS_PINCH_VP_MAX_PX = 160;
const DENS_PINCH_VP_MIN_PX = 24;
const DENS_PINCH_VP_GAP   = 6;               // …starting this far right of the current candle…
const DENS_PINCH_VP_RGB   = '255,127,0';     // …in volume orange (as the '<' profile)…
const DENS_PINCH_VP_ALPHA = 0.32;
const DENS_PINCH_LVN_RGB  = '116,72,255';    // …indigo for the purple / orange view's thin side (as the '<' profile)…
const DENS_PINCH_DUAL_ALPHA = 0.3;           // …fainter than the '<' profile's, so it doesn't dominate the pinch (0.55 was too loud)
// …liquidity vs volume view (as the '<' profile's 7th mode, avwap_replay.js LDIV_*): yellow
// liquidity outranks volume, orange both high and agreeing, grey volume outranks liquidity…
const DENS_PINCH_LDIV_RGB   = [null, '255,220,50', '160,160,160', '255,152,0'];   // by class: none, liq, vol, both
const DENS_PINCH_LDIV_ALPHA = 0.45;          // …as LDIV_ALPHA…
const DENS_PINCH_LDIV_DIM   = 0.3;           // …and LDIV_DIM_ALPHA for the grey;
const DENS_PINCH_OUTLINE_W  = 1.5;           // …its volume POC outlined this thick…
const DENS_PINCH_OUTLINE_MIN = 10;           // …and at least this long (px), so the outline around a short or empty bar still reads
const DENS_PINCH_POC_W    = 2;               // …and the three POC lines' width in the levels view
const DENS_PINCH_LIT_MIN_H = 3;              // lit POC bars on the pinch volume profile: at least this tall (px), so thin bins keep them
// Shift+H breakout marks (orange-only step; _evalPinchBreakout): a density POC
// line counts as colored (not grey) from this steepness (steepK 0…1)…
export const DENS_BO_MIN_K = 0.25;
const DENS_BO_UP_RGB  = '57,255,20';     // …a bullish breakout's mark neon green…
const DENS_BO_DN_RGB  = '255,0,255';     // …a bearish one's magenta…
const DENS_BO_SIZE    = 5;               // …half-width (px)…
const DENS_BO_GAP     = 6;               // …this far past the candle's low / high
// The pinch's aVWAPs view (_drawPinchAvwaps): faint / bright (the ones
// making the density POC: ending within DENS_AV_NEAR density levels of it)…
const DENS_AV_ALPHA   = [0.16, 0.7];
const DENS_AV_NEAR    = 1.5;
const DENS_AV_MAX     = 300;             // …at most this many lines a group (long spans thinned)…
const DENS_AV_STEPS   = 8;               // …and their direction colors in this many steepness steps a side
// Shift+click on a pinch (chart.js widenPinchZoneAt, F.zoneStep): each
// density POC widened into a zone of ±this × ATR(14) (at least DENS_AV_NEAR
// levels), a step a click, with the aVWAPs ending inside it drawn bright
const DENS_ZONE_ATR   = [0.25, 0.5, 1];
const DENS_STRIP_W    = 8;      // pinch levels view: each distribution as a vertical strip this wide…
const DENS_STRIP_GAP  = 3;      // …this far apart…
const DENS_STRIP_ALPHA = [0.12, 0.9];   // …shaded sparse … dense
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

/** The pinch breakout setup's mound test (see _evalPinchBreakout): whether
 * the volume POC and every price in peaks (the density POCs) sit in one
 * mound of V ({ priceMin, binSize, bins, max }) — the run of levels above
 * half the POC's volume around the POC, where an empty level holding a
 * density POC counts as filled when it touches the mound (bridging to more
 * orange past it, or at the mound's edge; a run of such levels too). Any
 * other empty level ends it; a density POC outside the profile is outside. */
export function pinchMoundHolds(V, poc, peaks) {
  const nB = V.bins.length, binOf = p => Math.floor((p - V.priceMin) / V.binSize);
  const densBins = peaks.map(binOf);
  if (densBins.some(b => b < 0 || b >= nB)) return false;
  const orange = b => V.bins[b] > V.max / 2, dens = b => densBins.includes(b);
  const grow = (b, step) => {          // the mound's last level from b going step (±1)
    for (;;) {
      let j = b + step;
      if (j >= 0 && j < nB && orange(j)) { b = j; continue; }
      while (j >= 0 && j < nB && !orange(j) && dens(j)) j += step;   // density-filled gap levels
      if (j !== b + step && j >= 0 && j < nB && orange(j)) { b = j; continue; }   // bridged to more orange
      return j !== b + step ? j - step : b;   // density-filled levels at the edge belong to the mound
    }
  };
  const pb = Math.max(0, Math.min(nB - 1, binOf(poc))), lo = grow(pb, -1), hi = grow(pb, 1);
  return densBins.every(b => b >= lo && b <= hi);
}

/** A pinch's pair of anchors, as of bar n: candle a fixed on its side
 * ('hi': its high is the pair's top; 'lo': its low the bottom) and the
 * other found — the lowest-low (highest-high) candle in [a, n], earliest on
 * ties, moving with new extremes. { hi, lo } bar indices. */
export function pinchPair(engine, a, n, side = 'hi') {
  const H = engine._highs, L = engine._lows;
  // The other end is searched after the anchor only, so it's always another
  // candle (the anchor itself could otherwise be its own opposite extreme
  // and both groups would be the same fan).
  if (n <= a) return { hi: a, lo: a };
  let o = a + 1;
  if (side === 'lo') { for (let i = a + 2; i <= n; i++) if (H[i] > H[o]) o = i; return { hi: o, lo: a }; }
  for (let i = a + 2; i <= n; i++) if (L[i] < L[o]) o = i;
  return { hi: a, lo: o };
}

/** A Shift+H pinch anchored on candle a (side: see pinchPair), as of bar t, from scratch (the Shift+N
 * pinch coloring, chart.js): { poc (the volume POC), peaks (the high's and
 * the low's density POCs), nets (net slope at each, as pinchPocStyle),
 * ks (steepK of each), setup (pinchMoundHolds) } — peaks null without
 * both densities — or null without volume. */
export function pinchStateAt(engine, a, t, side = 'hi') {
  const { hi, lo } = pinchPair(engine, a, t, side);
  const h = engine._vpHistogram(Math.min(hi, lo), t, DENS_PINCH_VP_BINS);
  if (!h) return null;
  let max = 0;
  for (const v of h.bins) if (v > max) max = v;
  if (!(max > 0)) return null;
  const poc = engine._vpPocValueArea(h.priceMin, h.binSize, h.bins, 0.7).poc;
  const P = [hi, lo].map(x => fanDensity(engine, x, t, true, true));
  if (P.some(q => !q || !(q.max > 0))) return { poc, peaks: null, setup: false };
  const nets = P.map(q => {
    const k = Math.max(0, Math.min(q.dens.length - 1, Math.floor((q.peak - q.lo) / q.step))), d = q.dens[k];
    return d > 0 ? (q.slUp[k] - q.slDn[k]) / d : 0;
  });
  const peaks = P.map(q => q.peak);
  return { poc, peaks, nets, ks: nets.map(x => steepK(Math.abs(x))),
    setup: pinchMoundHolds({ priceMin: h.priceMin, binSize: h.binSize, bins: h.bins, max }, poc, peaks) };
}

/** Direction view color: steepness k (0..1) along its direction's ramp —
 * rising grey → teal → neon green, falling grey → red → magenta (the σ-zone
 * colors) — so a flat level is grey and the steepest the most electric. */
export function rampRgb(rising, k) {
  const [g, mid, end] = (rising ? DENS_DIR_RAMP.up : DENS_DIR_RAMP.down).map(c => c.split(',').map(Number));
  const [p, q, t] = k <= 0.5 ? [g, mid, k / 0.5] : [mid, end, (k - 0.5) / 0.5];
  return p.map((x, i) => Math.round(x + (q[i] - x) * t)).join(',');
}

/** A level's heatmap color from its net slope (rising minus falling
 * steepness, weighted, ATR per bar): where rising and falling aVWAPs cancel
 * out it's grey, as flat ones are — contested or idle ground. */
export function netRgb(slUp, slDn, dens) {
  const net = dens > 0 ? (slUp - slDn) / dens : 0;
  return rampRgb(net >= 0, steepK(Math.abs(net)));
}

/** Direction heatmaps: a steady strength — full by DENS_DIR_HEAT_FULL of the
 * densest level, so color (direction, steepness) isn't diluted by density;
 * only the sparsest levels fade. */
function dirHeatAlpha(t, full, at = DENS_DIR_HEAT_FULL) { return full * Math.min(1, t / at); }

/** A pinch half's density POC line style: the color at its price by the
 * same rule as the strips and heatmaps (netRgb, the net slope there) — grey
 * where rising and falling balance out or the aVWAPs are flat, then teal →
 * neon green as rising takes over, red → magenta as falling does (a floor at
 * plain teal / red was tried: it showed teal on balanced, grey levels) —
 * and, since both can share a color, the more recent extreme's (the
 * shorter line) dashed, the older one's solid (their butterflies' centre
 * lines keep red / teal). */
function pinchPocStyle(ctx, D, P, width) {
  let rgb = D.rgb;
  if (P.densUp) {
    const k = Math.max(0, Math.min(P.dens.length - 1, Math.floor((P.peak - P.lo) / P.step)));
    const d = P.dens[k], u = d > 0 ? P.densUp[k] / d : 0.5;
    rgb = netRgb(P.slUp[k], P.slDn[k], d);
    const net = d > 0 ? (P.slUp[k] - P.slDn[k]) / d : 0;
    // net / k: the line's direction and how far it is from grey (steepK) — for checks and the breakout marker.
    D._pocDir = { rising: P.slUp[k] >= P.slDn[k], u, rgb, net, k: steepK(Math.abs(net)) };
  }
  ctx.strokeStyle = `rgba(${rgb},0.95)`;
  ctx.lineWidth = width;
  ctx.setLineDash(D.pinchRecent ? [7, 4] : []);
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

/** One Alt+H profile's drawing and its caches (FanDensityPrimitive keeps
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
    const hx0 = g.hx0 ?? g.x0;
    return g.rows.some(r => y >= r.y0 - 1 && y <= r.y1 + 1 && x >= hx0 - DENS_HIT_PAD && x <= hx0 + r.len + DENS_HIT_PAD);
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
    if (D.view === 'lines') {
      // Pinch levels view: only the density POC, from its own extreme candle
      // (D.pinchFrom) to now.
      const py = this._series.priceToCoordinate(P.peak);
      const lx = Math.max(0, (D.pinchFrom != null ? ts.logicalToCoordinate(D.pinchFrom) : null) ?? xa);
      this._geo = py == null ? null : { x0: lx, x1: xt, rows: [], peakY: py, peak: P.peak, lines: true };
      if (py != null) target.useMediaCoordinateSpace(({ context: ctx }) => {
        ctx.save();
        pinchPocStyle(ctx, D, P, DENS_PINCH_POC_W);   // (also sets D._pocDir, which the strips and marks read)
        // The aVWAPs view (D.noPocLine) leaves the line out: its bright aVWAPs show the POC.
        if (!D.noPocLine) { ctx.beginPath(); ctx.moveTo(lx, py); ctx.lineTo(xt, py); ctx.stroke(); }
        ctx.restore();
      });
      return;
    }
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
      rows.push({ y0: Math.min(ya, yb), y1: Math.max(ya, yb), len: t * maxLen, t, u: P.densUp ? du / P.dens[b] : null, up: du, dn: dd,
        kUp: P.densUp ? steepK(du > 0 ? P.slUp[b] / du : 0) : 0, kDn: P.densUp ? steepK(dd > 0 ? P.slDn[b] / dd : 0) : 0,
        net: P.densUp ? netRgb(P.slUp[b], P.slDn[b], P.dens[b]) : null });
    }
    // Direction butterfly: centre line half the bar room in; one scale for
    // both sides, the biggest side anywhere filling it. Its rows' len is
    // set to their right edge, for hitTest.
    // 'bars' (the first view): static — the centre line on the anchor
    // candle itself and a fixed size (DENS_BFLY_HALF px a side), so nothing
    // drifts sideways as replay moves on. 'float' (a click): half the bar
    // room in from the anchor, sized with the span, as the other profiles.
    const statik = D.view === 'bars';
    const bfly = statik ? { half: DENS_BFLY_HALF, cx: xa, scale: 0 } : { half: maxLen / 2, cx: x0 + maxLen / 2, scale: 0 };
    let hx0 = x0;
    if (P.densUp) {
      let m = 0;
      for (const r of rows) m = Math.max(m, r.up, r.dn);
      bfly.scale = m > 0 ? bfly.half / m : 0;
      hx0 = bfly.cx - bfly.half;
      for (const r of rows) r.len = bfly.cx - hx0 + r.up * bfly.scale;   // right edge from hx0, for hitTest
    }
    const peakY = this._series.priceToCoordinate(P.peak);
    this._geo = { x0, x1, hx0, rows, peakY: peakY ?? -1e9, peak: P.peak, equal: D.equal, heat: D.view === 'heat' };
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      for (const r of rows) {
        if (r.u != null && D.view !== 'heat') {
          // Direction, bars: a butterfly — rising aVWAPs to the right of the
          // centre line, falling ones to the left, each side as long as its
          // share of the level (against the biggest side anywhere), its color
          // its own steepness along its ramp (rampRgb). Bars both ways at one
          // price: aVWAPs going opposite ways there, crossing.
          const h = Math.max(1, r.y1 - r.y0 - 0.5), cx = bfly.cx;
          ctx.fillStyle = `rgba(${rampRgb(false, r.kDn)},${DENS_DIR_BAR_ALPHA})`;
          ctx.fillRect(cx - r.dn * bfly.scale, r.y0, r.dn * bfly.scale, h);
          ctx.fillStyle = `rgba(${rampRgb(true, r.kUp)},${DENS_DIR_BAR_ALPHA})`;
          ctx.fillRect(cx, r.y0, r.up * bfly.scale, h);
          continue;
        }
        if (D.view === 'heat') {
          // Heatmap: each level a band across the whole span, brighter the
          // denser, faint enough for the candles to read through — or, in the
          // direction view, its net-slope color at a steady strength
          // (dirHeatAlpha), only very sparse levels faded out.
          ctx.fillStyle = `rgba(${r.net ?? C.rgb},${(r.net ? dirHeatAlpha(r.t, DENS_DIR_STATIC_ALPHA, DENS_DIR_STATIC_FULL) : DENS_HEAT_ALPHA * r.t).toFixed(3)})`;
          // Whole-pixel edges, so neighboring levels meet without seams.
          const ya = Math.round(r.y0), yb = Math.round(r.y1);
          if (yb > ya) ctx.fillRect(x0, ya, x1 - x0, yb - ya);
        } else {
          ctx.fillStyle = `rgba(${C.rgb},${(DENS_ALPHA[0] + (DENS_ALPHA[1] - DENS_ALPHA[0]) * r.t).toFixed(3)})`;
          // A hair of gap between levels, so the bars read as a histogram.
          ctx.fillRect(x0, r.y0, r.len, Math.max(1, r.y1 - r.y0 - 0.5));
        }
      }
      if (P.densUp && rows.length) {
        // The butterfly's centre line.
        const yTop = Math.min(...rows.map(r => r.y0)), yBot = Math.max(...rows.map(r => r.y1));
        ctx.fillStyle = D.rgb ? `rgba(${D.rgb},0.7)` : DENS_DIR_AXIS;   // a pair direction half: its own color
        ctx.fillRect(Math.round(bfly.cx), yTop, 1, yBot - yTop);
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
        // A pinch half's density POC runs from its own extreme candle to now,
        // in its dominant direction's color (pinchPocStyle).
        const px0 = D.pinchFrom != null ? Math.max(0, ts.logicalToCoordinate(D.pinchFrom) ?? x0) : x0;
        if (D.pinchFrom != null) { ctx.save(); pinchPocStyle(ctx, D, P, DENS_PINCH_POC_W); }
        ctx.beginPath(); ctx.moveTo(px0, peakY); ctx.lineTo(x1, peakY); ctx.stroke();
        if (D.pinchFrom != null) ctx.restore();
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
          ctx.fillStyle = P.densUp
            ? `rgba(${netRgb(P.slUp[b], P.slDn[b], P.dens[b])},${dirHeatAlpha(v, DENS_MOVE_ALPHA).toFixed(3)})`
            : `rgba(${C.rgb},${(DENS_MOVE_ALPHA * v).toFixed(3)})`;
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

/** Draws the ChartManager's Alt+H profiles (_fanDensList: [{ id, a, top,
 * equal, view }], oldest first) on the candles' pane. */
/** An aVWAP's direction color key as of bar top (as fanDensity's direction:
 * its slope over the last DENS_DIR_BARS bars in ATR per bar; flat under
 * DENS_DIR_FLAT), quantized to DENS_AV_STEPS steepness steps a side so lines
 * share a few paths: 'f0' flat, else 'u<k>' / 'd<k>'. */
function avwapColorKey(e, c, top, atr) {
  const cv = e._cumVol, cp = e._cumPV, vol0 = c > 0 ? cv[c - 1] : 0, pv0 = c > 0 ? cp[c - 1] : 0;
  const j = Math.max(c, top - DENS_DIR_BARS), vt = cv[top] - vol0, vj = cv[j] - vol0, k = top - j;
  if (!(vt > 0) || !(vj > 0) || k <= 0 || !(atr > 0)) return 'f0';
  const sl = ((cp[top] - pv0) / vt - (cp[j] - pv0) / vj) / k / atr;
  if (Math.abs(sl) < DENS_DIR_FLAT) return 'f0';
  return `${sl > 0 ? 'u' : 'd'}${Math.round(steepK(Math.abs(sl)) * DENS_AV_STEPS)}`;
}
/** A color key's rgb (the direction ramp, rampRgb). */
export function avwapKeyRgb(key) { return key === 'f0' ? rampRgb(true, 0) : rampRgb(key[0] === 'u', Number(key.slice(1)) / DENS_AV_STEPS); }
/** An aVWAP from candle c, as of bar top: its value and color key. */
export function avwapAt(e, c, top, atr = e._getAtr(DENS_ATR)[top]) {
  const cv = e._cumVol, cp = e._cumPV, v = cv[top] - (c > 0 ? cv[c - 1] : 0);
  return v > 0 ? { end: (cp[top] - (c > 0 ? cp[c - 1] : 0)) / v, key: avwapColorKey(e, c, top, atr) } : null;
}

/** Draws fans of aVWAPs as of bar top in media coordinates: for each group
 * { from, to = top, bright(end, c) → bool, hide(end, c) → bool }, one aVWAP
 * from each candle in [from, to] (thinned to DENS_AV_MAX), drawn from its
 * candle to top, in its direction color (avwapColorKey) — faint
 * (DENS_AV_ALPHA[0]) unless bright(end) (DENS_AV_ALPHA[1]); hide(end) skips
 * it. Shared by the pinch's aVWAPs view and the Shift+A cycle. */
export function drawAvwapFan(ctx, chart, series, e, top, groups, alpha = DENS_AV_ALPHA, opts = {}) {
  const ts = chart.timeScale(), range = ts.getVisibleLogicalRange();
  if (!range || !e?._cumVol) return;
  const cv = e._cumVol, cp = e._cumPV, atr = e._getAtr(DENS_ATR)[top];
  const xFrom = Math.max(0, Math.floor(range.from) - 1), xTo = Math.min(top, Math.ceil(range.to) + 1);   // only what's on screen
  // opts.minPx (low-res): a point only every this many px along each line
  // (the last bar always), instead of one per bar.
  const jStep = opts.minPx ? Math.max(1, Math.ceil(opts.minPx / ts.options().barSpacing)) : 1;
  const faint = new Map(), bright = new Map(), styled = new Map();   // color key (or rgba, opts.styleOf) → Path2D
  const pathFor = (m, key) => m.get(key) ?? m.set(key, new Path2D()).get(key);
  for (const g of groups) {
    const to = Math.min(g.to ?? top, top);
    // The lines to draw: every candle's (thinned to DENS_AV_MAX), or with
    // opts.maxLines (low-res) at most that many, picked evenly among the shown ones.
    const keep = [];
    const stride = opts.maxLines ? 1 : Math.max(1, Math.ceil((to - g.from + 1) / DENS_AV_MAX));
    for (let c = g.from; c <= to; c += stride) {
      const av = avwapAt(e, c, top, atr);
      if (av && !g.hide?.(av.end, c)) keep.push([c, av]);
    }
    const pick = opts.maxLines && keep.length > opts.maxLines
      ? Array.from({ length: opts.maxLines }, (_, k) => keep[Math.round(k * (keep.length - 1) / (opts.maxLines - 1))])
      : keep;
    for (const [c, av] of pick) {
      // opts.styleOf(end, c) → an rgba() string overrides the direction color (own paths, in `styled`).
      const path = opts.styleOf ? pathFor(styled, opts.styleOf(av.end, c)) : pathFor(g.bright?.(av.end, c) ? bright : faint, av.key);
      const vol0 = c > 0 ? cv[c - 1] : 0, pv0 = c > 0 ? cp[c - 1] : 0;
      let started = false;
      for (let j = Math.max(c, xFrom); j <= xTo; j = j < xTo && j + jStep > xTo ? xTo : j + jStep) {
        const v = cv[j] - vol0;
        if (!(v > 0)) continue;
        const x = ts.logicalToCoordinate(j), y = series.priceToCoordinate((cp[j] - pv0) / v);
        if (x == null || y == null) continue;
        if (started) path.lineTo(x, y); else { path.moveTo(x, y); started = true; }
      }
    }
  }
  ctx.save();
  ctx.lineWidth = 1;
  for (const [key, path] of faint) { ctx.strokeStyle = `rgba(${avwapKeyRgb(key)},${alpha[0]})`; ctx.stroke(path); }
  for (const [key, path] of bright) { ctx.strokeStyle = `rgba(${avwapKeyRgb(key)},${alpha[1]})`; ctx.stroke(path); }
  for (const [style, path] of styled) { ctx.strokeStyle = style; ctx.stroke(path); }
  ctx.restore();
}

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
   * where several overlap), or null. The pinch's volume profile answers with
   * its Shift+H entry's id. */
  hitTest(x, y) {
    for (const v of [...(this._vpGeos ?? [])].reverse()) {
      if (x >= v.xl - DENS_HIT_PAD && x <= v.xr + DENS_HIT_PAD && y >= v.yTop && y <= v.yBot) return v.id;
      if (Math.abs(y - v.pocY) <= DENS_HIT_PAD && x >= v.x0 && x <= v.xr) return v.id;
    }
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
    this._drawPinchVp(target);
    // Profiles not revealed yet (anchor past the current bar) draw nothing.
    for (const id of this._byId.keys()) if (!list.some(D => D.id === id && D.top >= D.a)) this._byId.get(id)._geo = null;
  }

  /** The Shift+H pinch's volume profile (chart.js _fanPinches, one per pinch): the normal
   * volume-at-price histogram over both legs (from the earlier swing to now),
   * drawn from the current candle leftward so it stays clear of the
   * butterflies at the swings, with its POC line across the span. */
  _drawPinchVp(target) {
    this._vpGeos = [];
    this._vpCache ??= new Map();
    for (const F of this._cm._fanPinches ?? []) {
      if (F.avwaps || F.zoneStep) this._drawPinchAvwaps(target, F);   // under the rest
      this._drawOnePinchVp(target, F);
      const c = this._vpCache.get(F.id);   // only this bar's profile (a skipped draw can leave an older one)
      if (c?.vp && c.key === `${F.from}|${F.top}`) this._evalPinchBreakout(F, c.vp);
      if (F.vp === 'hvn') this._drawBreakoutMarks(target, F);
    }
    this._vpGeo = this._vpGeos.at(-1) ?? null;   // for checks
  }

  _drawOnePinchVp(target, F) {
    const e = this._cm._engine;
    if (!F || !e || !this._chart || !this._series) return;
    const key = `${F.from}|${F.top}`;
    let c = this._vpCache.get(F.id);
    if (!c || c.key !== key || c.engine !== e) {
      const h = e._vpHistogram(F.from, F.top, DENS_PINCH_VP_BINS);
      c = { key, engine: e, vp: h ? { ...h, poc: e._vpPocValueArea(h.priceMin, h.binSize, h.bins, 0.7).poc, max: Math.max(...h.bins) } : null };
      this._vpCache.set(F.id, c);
    }
    const V = c.vp;
    if (!V || !(V.max > 0)) return;
    // Liquidity vs volume (F.vp 'ldiv'): D and class per level on the same bins, once.
    if (F.vp === 'ldiv' && !V.ldiv) {
      const { D, cls } = e._liqVolBins(F.from, F.top, V.priceMin, V.binSize, V.bins);
      let dMax = 0;
      for (const d of D) dMax = Math.max(dMax, Math.abs(d));
      V.ldiv = { D, cls, dMax };
    }
    const ts = this._chart.timeScale(), x0 = ts.logicalToCoordinate(F.from), xr = ts.logicalToCoordinate(F.top);
    if (x0 == null || xr == null) return;
    // Drawn from the current candle rightward, into the empty space past it,
    // so it stays off the candles and the butterflies (leftward overlapped them).
    // …sized to the room there before the price axis (often only the chart's
    // right margin when replay sits at the edge).
    const xs = xr + DENS_PINCH_VP_GAP + ts.options().barSpacing, room = ts.width() - xs - 2;   // a candle's width of space first
    const width = Math.max(DENS_PINCH_VP_MIN_PX, Math.min((xr - x0) * DENS_PINCH_VP_WIDTH, DENS_PINCH_VP_MAX_PX, room));
    let yTop = Infinity, yBot = -Infinity;
    const pocY = this._series.priceToCoordinate(V.poc);
    if (F.lines) { this._drawPinchStrips(target, F, V, xr, xs, Math.max(0, x0), pocY, width); return; }
    if (F.anchors) this._drawAnchorStrips(target, F);   // then the volume profile as bars, below
    const pocBin = Math.floor((V.poc - V.priceMin) / V.binSize);
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      for (let b = 0; b < V.bins.length; b++) {
        const bar = this._pinchVpBar(F, V, b, width, pocBin);
        if (!bar) continue;
        const ya = this._series.priceToCoordinate(V.priceMin + (b + 1) * V.binSize), yb = this._series.priceToCoordinate(V.priceMin + b * V.binSize);
        if (ya == null || yb == null) continue;
        this._fillPinchVpBar(ctx, bar, xs, ya, yb);
        yTop = Math.min(yTop, ya); yBot = Math.max(yBot, yb);
      }
      // The bars at the two density POCs' prices, in those POCs' colors.
      this._litDensityPocBars(ctx, F, V, xs, b => this._pinchVpBar(F, V, b, width, pocBin)?.len ?? 0);
      this._strokePinchVpOutline(ctx, F, V, xs, width, pocBin);
      if (pocY != null) {
        ctx.strokeStyle = `rgba(${DENS_PINCH_VP_RGB},0.95)`;
        ctx.lineWidth = DENS_PINCH_POC_W;
        // Ending at the current candle, not into the profile (its POC bar is lit instead).
        ctx.beginPath(); ctx.moveTo(Math.max(0, x0), pocY); ctx.lineTo(xr, pocY); ctx.stroke();
      }
      ctx.restore();
    });
    this._vpGeos.push({ id: F.id, x0: Math.max(0, x0), xl: xs, xr: xs + width, yTop, yBot, pocY: pocY ?? -1e9, poc: V.poc });
  }

  /** The pinch's levels view: right of the current candle, the two groups'
   * densities as thin vertical strips (each price shaded by how many aVWAPs
   * sit there, colored by their direction and steepness as the butterflies),
   * ordered by time — the older extreme's group left, the more recent one's
   * right — then the volume profile at its normal size (orange, or purple /
   * orange after a second Shift+H). Each strip gets a bright tick at its POC;
   * all three POC lines end at the current candle. */
  _drawPinchStrips(target, F, V, xr, xs, x0, vpPocY, vpWidth) {
    // Ordered by their extremes' time: the older group's strip left, the
    // more recent one's right (next to the volume profile).
    const halves = ['phi', 'plo'].map(k => {
      const D = (this._cm._fanDensList ?? []).find(q => q.id === `${F.id}:${k}`);
      const P = D ? this._byId.get(D.id)?._prof : null;
      return D && P && P.max > 0 ? { D, P } : null;
    }).sort((p, q) => (p?.D.a ?? -1) - (q?.D.a ?? -1));
    const W = DENS_STRIP_W, G = DENS_STRIP_GAP;
    const xOf = k => xs + k * (W + G);
    const yOf = p => this._series.priceToCoordinate(p);
    let yTop = Infinity, yBot = -Infinity;
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      // A column of price cells; cell(b) → [rgb, alpha] or null.
      const column = (x, lo, step, n, cell) => {
        for (let b = 0; b < n; b++) {
          const c = cell(b);
          if (!c) continue;
          const ya = yOf(lo + (b + 1) * step), yb = yOf(lo + b * step);
          if (ya == null || yb == null) continue;
          const a = Math.round(ya), z = Math.round(yb);
          if (z <= a) continue;
          ctx.fillStyle = `rgba(${c[0]},${c[1].toFixed(3)})`;
          ctx.fillRect(x, a, W, z - a);
          yTop = Math.min(yTop, a); yBot = Math.max(yBot, z);
        }
      };
      const tick = (x, y, rgb) => {
        if (y == null) return;
        ctx.fillStyle = `rgba(${rgb},1)`;
        ctx.fillRect(x - 1, Math.round(y) - 1, W + 2, 3);
      };
      halves.forEach((h, k) => {
        if (!h) return;
        const { D, P } = h, x = xOf(k);
        column(x, P.lo, P.step, P.dens.length, b => {
          const t = P.dens[b] / P.max;
          if (t < 0.02) return null;
          return [P.densUp ? netRgb(P.slUp[b], P.slDn[b], P.dens[b]) : D.rgb, DENS_STRIP_ALPHA[0] + (DENS_STRIP_ALPHA[1] - DENS_STRIP_ALPHA[0]) * t];
        });
        // Its POC line ends at the current candle (as the volume POC's); the
        // strip just gets a tick at that price.
        const py = yOf(P.peak);
        if (py != null) tick(x, py, D._pocDir?.rgb ?? D.rgb);
      });
      // The volume profile as a mini histogram (a strip lost its shape):
      // orange bars, or purple / orange after a second Shift+H, at most
      // DENS_MINI_VP_W px, within the room before the price axis.
      // Its normal size (as the other views'), within the room left after the strips.
      const xv = xOf(2), mw = Math.max(12, Math.min(vpWidth, this._chart.timeScale().width() - xv - 2));
      const pocBin = Math.floor((V.poc - V.priceMin) / V.binSize);
      for (let b = 0; b < V.bins.length; b++) {
        const bar = this._pinchVpBar(F, V, b, mw, pocBin);
        if (!bar) continue;
        const ya = yOf(V.priceMin + (b + 1) * V.binSize), yb = yOf(V.priceMin + b * V.binSize);
        if (ya == null || yb == null) continue;
        this._fillPinchVpBar(ctx, bar, xv, ya, yb);
        yTop = Math.min(yTop, ya); yBot = Math.max(yBot, yb);
      }
      this._litDensityPocBars(ctx, F, V, xv, b => this._pinchVpBar(F, V, b, mw, pocBin)?.len ?? 0);
      this._strokePinchVpOutline(ctx, F, V, xv, mw, pocBin);
      if (vpPocY != null) {
        // Across the pinch, ending at the current candle — not into the mini
        // histogram's space (its POC bar is lit instead).
        ctx.strokeStyle = `rgba(${DENS_PINCH_VP_RGB},0.95)`;
        ctx.lineWidth = DENS_PINCH_POC_W;
        ctx.beginPath(); ctx.moveTo(x0, vpPocY); ctx.lineTo(xr, vpPocY); ctx.stroke();
      }
      ctx.restore();
    });
    this._vpGeos.push({ id: F.id, x0, xl: xs, xr: xOf(2) + vpWidth, yTop, yBot, pocY: vpPocY ?? -1e9, poc: V.poc, strips: true });
  }

  /** One level of a pinch's volume profile in its mode (F.vp, chart.js
   * DENS_PINCH_VP_MODES), width px for the longest bar: { len, segs:
   * [[len, rgb, alpha]] } (segments laid left to right), or null for none.
   * 'vol': orange by volume. 'dual': the '<' profile's 'both' — orange as
   * far as the level is above half the POC's volume, indigo as far as it's
   * below. 'hvn': only that orange side, no indigo. 'ldiv': the '<'
   * profile's liquidity vs volume (7th mode, LDIV_*) — yellow where the
   * level's liquidity rank beats its volume rank (a defended stand the VP
   * undersells), orange where both are high and agree, grey where volume
   * beats liquidity (big only from time spent there), all on one scale.
   * The volume POC's bar is outlined in orange there (_strokePinchVpOutline),
   * its class color kept inside; elsewhere it's solid orange, at its own length. */
  _pinchVpBar(F, V, b, width, pocBin) {
    const t = V.bins[b] / V.max, poc = b === pocBin;
    let segs;
    if (F.vp === 'ldiv') {
      const L = V.ldiv, c = L?.cls[b], d = L?.D[b] ?? 0;
      const len = L?.dMax > 0 ? Math.abs(d) / L.dMax * width : 0;
      segs = c && len > 0 ? [[len, DENS_PINCH_LDIV_RGB[c], c === 2 ? DENS_PINCH_LDIV_DIM : DENS_PINCH_LDIV_ALPHA]] : [];
      // The volume POC outlined, not filled, so its level's own color shows inside.
      if (poc) return { len: Math.max(DENS_PINCH_OUTLINE_MIN, len), segs, outline: DENS_PINCH_VP_RGB };
    } else if (F.vp === 'dual' || F.vp === 'hvn') {
      const hx = Math.max(0, t - 0.5) * 2 * width, lx = F.vp === 'dual' ? Math.max(0, 0.5 - t) * 2 * width : 0;
      segs = [lx > 0 && [lx, DENS_PINCH_LVN_RGB, DENS_PINCH_DUAL_ALPHA], hx > 0 && [hx, DENS_PINCH_VP_RGB, DENS_PINCH_DUAL_ALPHA]].filter(Boolean);
    } else segs = t > 0 ? [[t * width, DENS_PINCH_VP_RGB, DENS_PINCH_VP_ALPHA]] : [];
    if (poc) { const L = Math.max(3, ...segs.map(g => g[0])); return { len: L, segs: [[L, DENS_PINCH_VP_RGB, 1]], poc: true }; }   // (poc: drawn solid, full bin height)
    if (!segs.length) return null;
    return { len: Math.max(...segs.map(g => g[0])), segs };
  }

  /** Paints a _pinchVpBar from x between ya (top) and yb. Segments overlap
   * from x (indigo then orange, as the 'both' view draws them). */
  _fillPinchVpBar(ctx, bar, x, ya, yb) {
    const h = Math.max(1, yb - ya - 0.5);
    for (const [len, rgb, a] of bar.segs) {
      ctx.fillStyle = `rgba(${rgb},${a})`;
      if (bar.poc) ctx.fillRect(x, ya - 0.5, len, h + 1); else ctx.fillRect(x, ya, len, h);
    }
  }

  /** The volume POC's orange outline in the liquidity vs volume view
   * (_pinchVpBar's outline), stroked after the lit density POC bars so
   * they can't paint over it. */
  _strokePinchVpOutline(ctx, F, V, x, width, pocBin) {
    if (F.vp !== 'ldiv') return;
    const bar = this._pinchVpBar(F, V, pocBin, width, pocBin);
    if (!bar?.outline) return;
    const ya = this._series.priceToCoordinate(V.priceMin + (pocBin + 1) * V.binSize), yb = this._series.priceToCoordinate(V.priceMin + pocBin * V.binSize);
    if (ya == null || yb == null) return;
    const W = DENS_PINCH_OUTLINE_W, o = W / 2, h = Math.max(DENS_PINCH_LIT_MIN_H, yb - ya), y = Math.round((ya + yb) / 2 - h / 2);
    ctx.lineWidth = W;
    ctx.strokeStyle = `rgba(${bar.outline},1)`;
    ctx.strokeRect(Math.round(x) + o, y - o, Math.round(bar.len) - 2 * o, Math.round(h) + 2 * o);
  }

  /** The pinch's aVWAPs view (a click — chart.js): every aVWAP of both
   * groups, as of the current bar — one from each candle from the group's
   * anchor on, drawn from its candle to now, each colored as it counts in
   * the density view: its slope over the last DENS_DIR_BARS bars (ATR per
   * bar) along the direction ramp (rampRgb — grey → teal → neon green
   * rising, grey → red → magenta falling, more electric the steeper; flat
   * grey), faint. The ones ending within DENS_AV_NEAR density levels
   * of their group's density POC are drawn brighter: those are the aVWAPs
   * that make it. Long spans are thinned to at most DENS_AV_MAX lines a group.
   * Widened (F.zoneStep, _pinchZones): bright are the ones ending in their
   * group's zone instead — and outside this view (the strips, anchors,
   * everything) only those are drawn. */
  _drawPinchAvwaps(target, F) {
    const e = this._cm._engine;
    if (!e?._cumVol || !this._chart || !this._series) return;
    const zones = this._pinchZones(F);
    const groups = [];
    for (const k of ['phi', 'plo']) {
      const D = (this._cm._fanDensList ?? []).find(q => q.id === `${F.id}:${k}`);
      if (!D || D.a > F.top) continue;
      const z = zones?.find(q => q.D.id === D.id);
      if (z) {
        const inZone = end => end >= z.lo && end <= z.hi;
        groups.push({ from: D.a, bright: inZone, hide: F.avwaps ? undefined : end => !inZone(end) });
        continue;
      }
      if (zones && !F.avwaps) continue;
      const P = this._byId.get(D.id)?._prof, near = P ? DENS_AV_NEAR * P.step : 0;
      groups.push({ from: D.a, bright: (end) => !!P && Math.abs(end - P.peak) <= near });
    }
    target.useMediaCoordinateSpace(({ context: ctx }) => drawAvwapFan(ctx, this._chart, this._series, e, F.top, groups));
  }

  /** The breakout read on a pinch (see DENS_BO_*), judged at its current
   * bar F.top with the pinch as drawn there (no later bars):
   *  - setup: the volume POC and both density POCs in one mound — a run of
   *    levels above half the POC's volume (the orange-only step's bars);
   *    an empty level holding a density POC counts as filled where it
   *    touches the mound (at its edge, or bridging to more orange), any
   *    other empty level ends it;
   *  - direction: both density POC lines past grey (steepness ≥
   *    DENS_BO_MIN_K) in the candle's direction (green candle rising, red
   *    falling);
   *  - trigger: the candle touching none of the three POCs (green: low
   *    above all; red: high below all);
   *  - first: the candle before didn't already clear the POC the same way.
   * A first trigger with the setup and the direction is a breakout (a
   * colored mark); anything short of that gets no mark. Marks are
   * kept per pinch as replay passes each bar (so only bars visited since
   * the pinch was made or redrawn carry one). */
  _evalPinchBreakout(F, V) {
    const e = this._cm._engine, n = F.top;
    if (!e?._opens || n < 1) return;
    this._boMarks ??= new Map();
    let M = this._boMarks.get(F.id);
    if (!M || M.a !== F.a) this._boMarks.set(F.id, M = { a: F.a, marks: new Map() });
    if (M.marks.has(n)) return;
    const O = e._opens, C = e._closes, H = e._highs, Lw = e._lows;
    const dirOf = i => (C[i] > O[i] ? 1 : C[i] < O[i] ? -1 : 0);
    const dir = dirOf(n);
    if (!dir) { M.marks.set(n, null); return; }
    const poc = V.poc;
    const clears = i => (dir > 0 ? Lw[i] > poc : H[i] < poc);
    if (!clears(n) || (dirOf(n - 1) === dir && clears(n - 1))) { M.marks.set(n, null); return; }
    const halves = ['phi', 'plo'].map(k => (this._cm._fanDensList ?? []).find(q => q.id === `${F.id}:${k}`))
      .map(D => ({ D, P: D ? this._byId.get(D.id)?._prof : null })).filter(h => h.P && h.P.max > 0);
    if (halves.length < 2) { M.marks.set(n, null); return; }
    // Not touching the density POCs either: green, its low above both; red, its high below both.
    const beyond = halves.every(h => (dir > 0 ? Lw[n] > h.P.peak : H[n] < h.P.peak));
    if (!beyond) { M.marks.set(n, null); return; }
    const setup = pinchMoundHolds(V, poc, halves.map(h => h.P.peak));
    // No mound, no mark: the setup is the precondition, not a near miss.
    if (!setup) { M.marks.set(n, null); return; }
    const aligned = halves.every(h => {
      const pd = h.D._pocDir;
      return pd && pd.k >= DENS_BO_MIN_K && Math.sign(pd.net) === dir;
    });
    M.marks.set(n, aligned ? { dir } : null);   // breakouts only
  }

  /** The breakout marks of a pinch up to its current bar: a small triangle
   * under a bullish breakout candle (pointing up) or over a bearish one
   * (pointing down), neon green / magenta. Drawn only in the orange-only volume profile step. */
  _drawBreakoutMarks(target, F) {
    const M = this._boMarks?.get(F.id), e = this._cm._engine;
    if (!M || M.a !== F.a || !e || !this._chart || !this._series) return;
    const ts = this._chart.timeScale(), s = DENS_BO_SIZE;
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      for (const [i, m] of M.marks) {
        if (!m || i > F.top) continue;
        const x = ts.logicalToCoordinate(i);
        const y = this._series.priceToCoordinate(m.dir > 0 ? e._lows[i] : e._highs[i]);
        if (x == null || y == null) continue;
        const tip = m.dir > 0 ? y + DENS_BO_GAP : y - DENS_BO_GAP, base = tip + m.dir * s * 1.2;
        ctx.fillStyle = `rgba(${m.dir > 0 ? DENS_BO_UP_RGB : DENS_BO_DN_RGB},1)`;
        ctx.beginPath(); ctx.moveTo(x, tip); ctx.lineTo(x - s, base); ctx.lineTo(x + s, base); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    });
  }

  /** A widened pinch's density zones (F.zoneStep > 0, a Shift+click):
   * per group, [{ D, lo, hi }]; null when not widened. */
  _pinchZones(F) {
    const e = this._cm._engine, k = F.zoneStep ?? 0;
    if (!k || !e?._cumVol) return null;
    const atr = e._getAtr(DENS_ATR)[F.top];
    const out = [];
    for (const key of ['phi', 'plo']) {
      const D = (this._cm._fanDensList ?? []).find(q => q.id === `${F.id}:${key}`);
      const P = D ? this._byId.get(D.id)?._prof : null;
      if (!D || !P || !(P.max > 0) || D.a > F.top) continue;
      const m = DENS_ZONE_ATR[Math.min(k, DENS_ZONE_ATR.length) - 1];
      const hw = Math.max(DENS_AV_NEAR * P.step, Number.isFinite(atr) ? m * atr : 0);
      out.push({ D, lo: P.peak - hw, hi: P.peak + hw });
    }
    return out;
  }

  /** A pinch's two density POCs as [{ peak, rgb }] — their prices and line
   * colors (set when the halves drew their lines, pinchPocStyle). */
  _pinchDensityPocs(F) {
    const out = [];
    for (const k of ['phi', 'plo']) {
      const D = (this._cm._fanDensList ?? []).find(q => q.id === `${F.id}:${k}`);
      const P = D ? this._byId.get(D.id)?._prof : null;
      if (P && P.max > 0) out.push({ peak: P.peak, rgb: D._pocDir?.rgb ?? D.rgb, a: D.a });
    }
    return out.sort((p, q) => p.a - q.a);   // older extreme's group first, as the strips
  }

  /** Lights a volume profile's bars at the two density POC prices in those
   * POCs' line colors, at each bar's own length (len(b) px from x).
   * POCs sharing a bin — the volume POC and either or both density POCs —
   * split that bar lengthwise into equal segments, one per POC, in strip
   * order (volume orange, then the older group's, then the more recent
   * one's), so a coincidence reads as several colors on one bar instead of
   * the last one painted hiding the rest. Lit bars are at least
   * DENS_PINCH_LIT_MIN_H px tall, so they survive thin bins.
   * "Sharing" is judged on screen, not by bin: POCs whose bars would sit
   * closer than DENS_PINCH_LIT_MIN_H px (neighbouring bins when zoomed out)
   * merge into one split bar spanning their bins, instead of two padded
   * bars smearing into each other; zoomed in, they separate again. */
  _litDensityPocBars(ctx, F, V, x, len) {
    const binOf = p => Math.floor((p - V.priceMin) / V.binSize);
    const items = [{ b: binOf(V.poc), rgb: DENS_PINCH_VP_RGB, vol: true },
                   ...this._pinchDensityPocs(F).map(d => ({ b: binOf(d.peak), rgb: d.rgb }))];
    for (const it of items) {
      it.ya = this._series.priceToCoordinate(V.priceMin + (it.b + 1) * V.binSize);
      it.yb = this._series.priceToCoordinate(V.priceMin + it.b * V.binSize);
    }
    const live = items.filter(it => it.b >= 0 && it.b < V.bins.length && it.ya != null && it.yb != null);
    // Clusters: items in screen order, each joining the previous cluster
    // when its centre is within the minimum bar height of that cluster's.
    const order = live.map((it, k) => ({ ...it, k, yc: (it.ya + it.yb) / 2 })).sort((p, q) => p.yc - q.yc);
    const clusters = [];
    for (const it of order) {
      const c = clusters.at(-1);
      if (c && it.yc - c.at(-1).yc < DENS_PINCH_LIT_MIN_H) c.push(it); else clusters.push([it]);
    }
    for (const c of clusters) {
      if (c.length === 1 && c[0].vol) continue;   // the volume POC alone: already lit solid orange
      c.sort((p, q) => p.k - q.k);                // segment order: volume, older group, recent group
      const top = Math.min(...c.map(it => it.ya)), bot = Math.max(...c.map(it => it.yb));
      const h = Math.max(DENS_PINCH_LIT_MIN_H, bot - top + 0.5), y = (top + bot) / 2 - h / 2;
      const L = Math.max(3 * c.length, ...c.map(it => len(it.b))), seg = L / c.length;
      c.forEach((it, k) => {
        ctx.fillStyle = `rgba(${it.rgb},1)`;
        ctx.fillRect(Math.round(x + k * seg), y, Math.round(x + (k + 1) * seg) - Math.round(x + k * seg), h);
      });
    }
  }

  /** The pinch's anchors view: each group's density as a thin vertical strip
   * centred on its own extreme candle (shaded and colored as in
   * _drawPinchStrips), with a tick at its POC; the POC lines are drawn by the
   * halves themselves ('lines') and the volume profile stays as bars. */
  _drawAnchorStrips(target, F) {
    const ts = this._chart.timeScale(), W = DENS_STRIP_W;
    const yOf = p => this._series.priceToCoordinate(p);
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      for (const k of ['phi', 'plo']) {
        const D = (this._cm._fanDensList ?? []).find(q => q.id === `${F.id}:${k}`);
        const P = D ? this._byId.get(D.id)?._prof : null, xc = D ? ts.logicalToCoordinate(D.a) : null;
        if (!P || !(P.max > 0) || xc == null) continue;
        const x = Math.round(xc - W / 2);
        for (let b = 0; b < P.dens.length; b++) {
          const t = P.dens[b] / P.max;
          if (t < 0.02) continue;
          const ya = yOf(P.lo + (b + 1) * P.step), yb = yOf(P.lo + b * P.step);
          if (ya == null || yb == null) continue;
          const a = Math.round(ya), z = Math.round(yb);
          if (z <= a) continue;
          const rgb = P.densUp ? netRgb(P.slUp[b], P.slDn[b], P.dens[b]) : D.rgb;
          ctx.fillStyle = `rgba(${rgb},${(DENS_STRIP_ALPHA[0] + (DENS_STRIP_ALPHA[1] - DENS_STRIP_ALPHA[0]) * t).toFixed(3)})`;
          ctx.fillRect(x, a, W, z - a);
        }
        const py = yOf(P.peak);
        if (py != null) {
          ctx.fillStyle = `rgba(${D._pocDir?.rgb ?? D.rgb},1)`;
          ctx.fillRect(x - 1, Math.round(py) - 1, W + 2, 3);
        }
      }
      ctx.restore();
    });
  }
}
