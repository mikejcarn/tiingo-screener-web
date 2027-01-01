/**
 * Shift+D — aVWAP density zone maps: four ways to read where the aVWAPs
 * from a stretch of candles bunch up, and how those zones live over time.
 *
 * From the anchor (the candle under the mouse, or a ',' window's first
 * candle), one aVWAP from every candle since. The distribution of their
 * values is built as the density views do (avwap_density.js fanDensity), and
 * a level is "in a zone" when it's above half the densest level (the orange
 * side of the '<' profile's purple / orange, applied to aVWAP density).
 *
 * Steps (chart.js toggleZoneMapAtX, the entry's step; press order: 'gold',
 *  'size' (clicks: its histogram and its views, below), 'pinch', 'tape'
 *  (clicks: direction, then 'persist'), 'confl'):
 *  'gold'     the size step's ratio-map gold alone (drawGoldFill): as of
 *             each candle, the levels where the aVWAPs are heavier than
 *             average; no blue, no histogram. Opens on the flat version
 *             (the gold zone as one smooth, even, faint band for a
 *             background); a click (Z.goldView 'detail'): the detailed gold
 *             levels; again, back.
 *  'osc'      (out of the cycle, code kept) gold-zone oscillation (_oscData, _drawOsc): the size step's
 *             gold zone (goldZone: the ratio-gold run around its POC, on
 *             ZM_OSC_LW-wide levels) as of each candle, as a faint band; each
 *             visit to it (price entering and leaving) marked at its end —
 *             rejection (left the way it came: teal ▲ from above, red ▼
 *             from below) or pass-through (off-white ◆); each move away
 *             between visits as a dotted line to its furthest point; and,
 *             over the last ZM_OSC_WIN candles, the score — visits × median
 *             move away (ATR) × the zone's stability — right of the current
 *             candle (any candle's on hovering the band).
 *  'tape'     the zone tape: one column per candle, its distribution as of
 *             that candle (nothing after it) as purple / orange — orange as
 *             far as a level is above half the densest, indigo as far as it's
 *             below, within the distribution's extent — so zones show as
 *             orange streaks that form, drift, merge and fade, and gaps as
 *             indigo channels.
 *             A click on it: the direction view — each level colored by its
 *             aVWAPs' direction as of that candle (their rising share: teal
 *             where rising dominates, red where falling does, grey balanced),
 *             the zones (above half the densest) strong and the gaps faint,
 *             with a clear step between them.
 *  'persist'  zone persistence: each zone's peak (its densest level), as of
 *             each candle, linked from candle to candle into a track (to the
 *             nearest peak within ZM_LINK_ATR × ATR) — a line that starts
 *             when the zone appears and ends when it dissolves, thicker the
 *             longer it has lasted (full by ZM_AGE_FULL candles). Tracks
 *             shorter than ZM_MIN_TRACK candles are left out.
 *  'size'     size vs count: the volume-weighted distribution (each aVWAP
 *             counted by the volume traded since its candle) against the
 *             equal-weight one (each aVWAP once), both as shares — gold where
 *             the heavy-volume aVWAPs bunch more than the count says (size),
 *             blue where many aVWAPs sit but carry little volume (count) —
 *             as a histogram right of the current candle (as of it) beside a
 *             map or the aVWAPs that make it.
 *             Its views (ZM_SIZE_VIEWS, nextSizeView): three families, one
 *             per histogram (levelClass) — a click on the histogram steps
 *             the family — each in three modes — a click on the map /
 *             aVWAPs across the span steps the mode: its map over time →
 *             the aVWAPs making today's zones (_drawSizeAvwaps) → those
 *             judged at every candle (_drawSizeAvwapsOverTime), always
 *             with today's histogram beside. The families:
 *             ratio ('rmap' → 'avwaps' → 'avtime': size ÷ count, gold
 *             heavier, blue lighter, stronger the further from 1× and a
 *             little the more crowded) → difference ('map' → 'davwaps' →
 *             'davtime': size − count, so crowded levels count for more) →
 *             both shapes ('bmap' → 'bavwaps' → 'bavtime': the two
 *             distributions — pink where they share a level, gold where size
 *             reaches further, blue where count does). In the aVWAP
 *             views a gold level's heavier-than-average aVWAPs are drawn in
 *             gold, a blue level's lighter ones in blue, a pink level's all.
 *             In every view, the family's gold and blue POCs (sizePocs), their
 *             bars lit solid on the histogram.
 *             Shift+click (Z.levelW): wider density levels on the
 *             histogram and its POCs — the fine ones merged into
 *             ZM_LEVEL_ATR × ATR(14)-wide levels (regroup), a step a click,
 *             then back; the map and the aVWAPs keep the fine levels.
 *  'confl'    confluence with the volume profile, as of the current bar: the
 *             aVWAP zones (above half the densest) and the volume profile's
 *             mounds over the same span (above half its POC's volume) as two
 *             thin strips right of the current candle, and as bands across
 *             the span: magenta where both agree (a zone validated by volume
 *             and by cost basis), faint off-white for aVWAP-only zones,
 *             faint orange for volume-only mounds (orange as the VP's). A click on
 *             a band or the strips: the liquidity vs volume view — inside
 *             each aVWAP zone every level in the '<' liquidity vs volume
 *             class colors (yellow liquidity, grey volume, orange both), the
 *             zones as an off-white strip and that profile beside it; click
 *             again for the LVN view — the aVWAP zones off-white, the volume
 *             profile's low-volume nodes (gaps between two mounds) indigo,
 *             and cyan where a zone sits in one (cost bases clustered where
 *             little traded), as bands and three strips; click again to go
 *             back.
 * A further press removes it.
 */
import { fanDensity, drawAvwapFan, pinchPair } from './avwap_density.js';
import { strokeAngledAvwap } from './avwap_knots.js';
// The pinch step's two colors (no grades): rising teal, falling red — for
// its clouds, its bands and its anchors' lines alike.
const ZM_PINCH_UP_RGB = '38,166,154', ZM_PINCH_DN_RGB = '239,83,80';
const pinchRgb = sl => (sl >= 0 ? ZM_PINCH_UP_RGB : ZM_PINCH_DN_RGB);
const pinchLineColor = sl => ({ rgb: pinchRgb(sl), k: 1 });

const ZM_ORANGE      = '255,127,0';
const ZM_INDIGO      = '116,72,255';
const ZM_TAPE_ALPHA  = [0.5, 0.22];   // tape: orange / indigo at full strength
const ZM_TAPE_STEPS  = 6;             // tape: strength quantized to this many steps (runs merge)
const ZM_UP_RGB      = [38, 166, 154];   // tape, direction view (a click): rising teal…
const ZM_DN_RGB      = [239, 83, 80];    // …falling red…
const ZM_GREY_RGB    = [130, 130, 130];  // …balanced grey…
const ZM_DIR_STEPS   = 4;                // …dominance in this many steps a side…
const ZM_DIR_MIN     = 0.08;             // …levels under this share of the densest left out…
const ZM_DIR_ZONE_ALPHA = [0.28, 1];     // …zone levels (above half the densest): from just past the gaps' to solid, by density…
const ZM_ZONE_STEPS  = 12;               // …in this many steps…
const ZM_ZONE_GAMMA  = 1.6;              // …curved so the shoulders stay lighter and the densest cores pop…
const ZM_DIR_GAP_ALPHA  = [0.04, 0.15];  // …gap levels: faint — a clear step at the half line
const ZM_LINK_ATR    = 0.3;           // persist: a peak links to the last candle's nearest within this × ATR
const ZM_AGE_FULL    = 40;            // persist: full thickness at this many candles old
const ZM_MIN_TRACK   = 3;             // persist: tracks shorter than this are left out
const ZM_LINE_W      = [1, 3.5];      // persist: thickness new → old
const ZM_SIZE_RGB    = '255,214,0';   // size: by volume (gold)…
const ZM_COUNT_RGB   = '90,170,255';  // …by count (blue)
const ZM_BOTH_OVERLAP_RGB = '215,140,215';   // size, both shapes: where count and size overlap (mild magenta, solid against the fainter blue / gold)…
const ZM_BOTH_COUNT_RGB   = '90,170,255';    // …count's excess (blue, as ZM_COUNT_RGB)…
const ZM_BOTH_SIZE_RGB    = '255,214,0';     // …size's excess (gold, as ZM_SIZE_RGB)…
const ZM_BOTH_ALPHA       = [0.75, 0.4, 0.4];   // …[overlap, count, size]
const ZM_TIP_LONG_MS = 3500;          // the both-shapes view's tooltip delay
const ZM_SMAP_STEPS  = 6;             // size, over-time view: |difference| in this many steps…
const ZM_SMAP_MIN    = 0.08;          // …levels under this share of the column's largest left out…
const ZM_SMAP_ALPHA  = [0.08, 0.6];   // …opacity weak → strongest
const ZM_RMAP_CROWD  = 3;             // ratio map: crowding (count share) in this many opacity steps
const ZM_RATIO_FULL  = 3;             // size, ratio view: a bar full length at 3× (or ⅓×) the average weight…
const ZM_RATIO_MIN   = 0.05;          // …levels under this share of the most crowded left out
const ZM_AV_ALPHA    = [0.15, 0.85];  // size, aVWAPs views: a zone's lines weak → strongest level (its ratio and crowding, as the ratio map)
const ZM_BOTH_SHARED  = 0.5;          // size, both shapes' map / aVWAPs: a level is shared (pink) when its smaller share is at least this × its larger…
const ZM_BOTH_MIN     = 0.05;         // …levels under this share of the largest left out
const ZM_POC_MIN_H   = 3;             // size: the gold / blue POCs' lit histogram bars at least this tall (px), so thin levels keep them
const ZM_LEVEL_ATR   = [0.25, 0.5]; // size: Shift+click (Z.levelW) widens its density levels to this × ATR(14), a step a click, then back to the fine ones
const ZM_AV_MAX      = 300;
const ZM_SIZE_TAPES  = 4;
const ZM_TINT_ALPHA  = [0.2, 0.65];  // drawGoldFill tinted by angle: opacity weak → strongest gold
const ZM_PINCH_BAND_ALPHA  = 0.3;     // …the bands colored by angle, this strong…
const ZM_PINCH_ORANGE      = '255,127,0';   // …the detailed clouds in orange…
const ZM_PINCH_FILL_ALPHA = 0.9;       // pinch step: each fan's tinted gold × this (two may overlap)…
const ZM_PINCH_BASE_W     = 2.5;       // …the two anchors' aVWAPs this wide…
const ZM_PINCH_BASE_ALPHA = 0.95;      // …and this strong             // the size rows (_sizeRows) kept for this many anchors           // size, aVWAPs over time: at most this many lines (long spans thinned)
const ZM_HIST_GAP    = 6;
const ZM_HIST_W      = 140;
const ZM_VP_BINS     = 120;           // confl: the volume profile's levels
const ZM_BOTH_RGB    = '215,140,215'; // confl: both (magenta — as the size step's overlap)…
const ZM_BAND_ALPHA  = [0.22, 0.08, 0.08];   // …[both, aVWAP-only, volume-only]
const ZM_VOLONLY_RGB = '255,127,0';   // confl: volume mounds orange (as the VP's)…
const ZM_AVONLY_RGB  = '236,232,222'; // …aVWAP zones off-white
const ZM_AVLVN_RGB   = '0,229,255';   // confl, LVN view: an aVWAP zone inside a low-volume node (cyan)…
const ZM_LVN_ALPHA   = [0.24, 0.1];   // …band strength [zone in LVN, LVN]
const ZM_LDIV_ALPHA  = [0.22, 0.1];  // confl, liquidity vs volume view: band strength [yellow / orange, grey]
const ZM_STRIP_W     = 8;
const ZM_LABEL       = 'rgba(220,220,220,0.85)';
// Gold-zone oscillation ('osc' step, _oscData): the zone is the gold run around the ratio
// family's gold POC on levels of the size step's ZM_LEVEL_ATR[ZM_OSC_LW - 1] ATR width…
const ZM_OSC_LW       = 1;
const ZM_OSC_WIN      = 60;            // …its numbers over the last this many candles…
const ZM_GOLD_FLAT_RGB   = '255,127,0';   // the gold step's flat band: volume orange (as the VP's) — it marks where the volume-weighted aVWAPs settle
const ZM_GOLD_FLAT_ALPHA = 0.24;       // the gold step's flat (background) band: one even fill
// The flat band's click views (Z.goldView), in order, then the detailed map
// ('detail'): fill color (null: the theme's grey) and strength, and an
// optional edge line — quieter and greyscale versions, to sit under other indicators.
const ZM_GOLD_VIEWS = [
  { id: null,        label: 'flat band, orange',         rgb: ZM_GOLD_FLAT_RGB, a: ZM_GOLD_FLAT_ALPHA },
  { id: 'faint',     label: 'flat band, faded orange',   rgb: ZM_GOLD_FLAT_RGB, a: 0.12 },
  { id: 'grey',      label: 'flat band, grey',           rgb: null, a: 0.16 },
  { id: 'greyfaint', label: 'flat band, faded grey',     rgb: null, a: 0.08 },
  { id: 'edges',     label: 'grey edges only',           rgb: null, a: 0.03, edge: 0.4 },
  { id: 'detail',    label: 'detailed gold map' },
];
export const ZM_GOLD_VIEW_IDS = ZM_GOLD_VIEWS.map(v => v.id);
export const zmGoldViewLabel = id => ZM_GOLD_VIEWS.find(v => v.id === (id ?? null))?.label ?? '';
const zmGrey = () => (document.documentElement.classList.contains('light') ? '90,90,90' : '190,190,190');
const ZM_GOLD_FLAT_EMA   = 0.25;       // …its edges smoothed by this EMA weight (causal; lower = smoother, more lag)
const ZM_OSC_BAND_ALPHA = 0.2;         // …the zone drawn as a faint gold band…
const ZM_OSC_EXC      = 'rgba(236,232,222,0.5)';   // …each leg's furthest point a dotted off-white line…
const ZM_OSC_EXC_MIN  = 0.25;          // …from this many ATR away…
const ZM_OSC_PASS     = 'rgba(236,232,222,0.9)';   // …pass-throughs an off-white diamond…
const ZM_OSC_MARK     = 4;             // …marks this big (px)…
const ZM_OSC_GAP      = 5;             // …rejection marks this far past the candle
// …and with a click, the Ichimoku cloud beside it (ichimokuAt: 9 / 26 / 52, shifted 26 ahead)…
const ZM_ICHI         = [9, 26, 52, 26];   // [tenkan, kijun, senkou B, shift]
const ZM_ICHI_UP      = '38,166,154';      // …rising cloud (span A over B) teal…
const ZM_ICHI_DN      = '239,83,80';       // …falling red…
const ZM_ICHI_ALPHA   = [0.1, 0.5];        // …[fill, edges]…
const ZM_ICHI_EARLY   = 0.35;              // …× this where its windows still reach before the anchor (the first 52 + 26 − 1 bars)
// The cost-basis Ichimoku (the click after the cloud): the ratio family's blue POC as of
// each candle (bluePoc, on the zone's levels) as a line against the gold zone…
const ZM_CBI_W        = 1.5;
const ZM_CBI_ALPHA    = 0.9;
const ZM_CBI_JUMP     = 1.5;               // …broken where it jumps more than this × ATR in one candle…
const ZM_CBI_DOT      = 3.5;               // …its crosses through the zone as dots this big (px): up teal, down red
const ATR_N          = 14;

// The size step's views (Z.sizeView; clicks step them in this order,
// chart.js toggleZoneTapeAt): [family (which histogram, levelClass), mode
// (the map over time, the aVWAPs making today's zones, those over time)].
const ZM_SIZE_VIEWS = {
  rmap: ['ratio', 'map'], rgold: ['ratio', 'gold'], avwaps: ['ratio', 'now'], avtime: ['ratio', 'time'],
  map: ['diff', 'map'], dgold: ['diff', 'gold'], davwaps: ['diff', 'now'], davtime: ['diff', 'time'],
  bmap: ['both', 'map'], bgold: ['both', 'gold'], bavwaps: ['both', 'now'], bavtime: ['both', 'time'],
};
const ZM_SIZE_LEGACY = { ratio: 'rmap', diff: 'map', both: 'bmap' };   // the removed histogram-only views
const ZM_SIZE_KINDS = ['ratio', 'diff', 'both'], ZM_SIZE_MODES = ['map', 'gold', 'now', 'time'];   // 'gold': the map with only its gold (heavier) levels

/** The size step's next view after a click (chart.js toggleZoneTapeAt) on
 * part 'hist' (its histogram: the next family — ratio → difference → both
 * shapes — in the same mode) or anywhere else on it ('span', the map / the
 * aVWAPs: the next mode — map → gold only → today's aVWAPs → over time — in the same
 * family). */
export function nextSizeView(view, part) {
  const v = ZM_SIZE_VIEWS[view] ? view : ZM_SIZE_LEGACY[view] ?? 'rmap';
  let [kind, mode] = ZM_SIZE_VIEWS[v];
  const step = (L, x) => L[(L.indexOf(x) + 1) % L.length];
  if (part === 'hist') kind = step(ZM_SIZE_KINDS, kind); else mode = step(ZM_SIZE_MODES, mode);
  return Object.keys(ZM_SIZE_VIEWS).find(k => ZM_SIZE_VIEWS[k][0] === kind && ZM_SIZE_VIEWS[k][1] === mode);
}
const ZM_SIDE_RGB = { size: ZM_SIZE_RGB, count: ZM_COUNT_RGB, shared: ZM_BOTH_OVERLAP_RGB };

/** Shares on fine levels (lo, step; count ce, size cv) merged into levels
 * `width` wide (whole groups of fine levels, aligned to lo; at least one):
 * { lo, step, ce, cv }. width 0 or not finite: as they are. */
function regroup(lo, step, ce, cv, width) {
  const g = Number.isFinite(width) && width > 0 ? Math.max(1, Math.round(width / step)) : 1;
  if (g === 1) return { lo, step, ce, cv };
  const n = Math.ceil(ce.length / g), e2 = new Float32Array(n), v2 = new Float32Array(n);
  for (let b = 0; b < ce.length; b++) { e2[Math.floor(b / g)] += ce[b]; v2[Math.floor(b / g)] += cv[b]; }
  return { lo, step: step * g, ce: e2, cv: v2 };
}

/** A size-vs-count distribution's per-level data, from its two share
 * arrays (count ce, size cv): r the difference cv − ce scaled to the
 * largest |difference| (−1 … 1, m that largest); q the log ratio cv ÷ ce,
 * full (±1) at ZM_RATIO_FULL× either way; k the count share against the
 * most crowded level's; mm the larger of the two shares against the
 * largest share of either; o the smaller share ÷ the larger (1: they agree). */
function levelData(ce, cv) {
  const n = ce.length, r = new Float32Array(n), q = new Float32Array(n), k = new Float32Array(n), mm = new Float32Array(n), o = new Float32Array(n);
  const full = Math.log(ZM_RATIO_FULL);
  let m = 0, cmax = 0, mx = 0;
  for (let b = 0; b < n; b++) { m = Math.max(m, Math.abs(cv[b] - ce[b])); cmax = Math.max(cmax, ce[b]); mx = Math.max(mx, ce[b], cv[b]); }
  for (let b = 0; b < n; b++) {
    const c = ce[b], v = cv[b], hi = Math.max(c, v);
    r[b] = m > 0 ? (v - c) / m : 0;
    q[b] = c > 0 && v > 0 ? Math.max(-1, Math.min(1, Math.log(v / c) / full)) : 0;
    k[b] = cmax > 0 ? c / cmax : 0;
    mm[b] = mx > 0 ? hi / mx : 0;
    o[b] = hi > 0 ? Math.min(c, v) / hi : 0;
  }
  return { r, q, k, mm, o, m };
}

/** A level's class in a family (X: levelData arrays, b the level): { side
 * ('size' gold, 'count' blue, 'shared' pink), f (strength 0 … 1, quantized) },
 * or null when it's too weak to show. 'ratio': by the log ratio past
 * ZM_SMAP_MIN, strength by it and a little by the crowding, levels under
 * ZM_RATIO_MIN of the most crowded out. 'diff': by the scaled difference
 * past ZM_SMAP_MIN, strength by it. 'both' (the two shapes): shared where the
 * smaller share is at least ZM_BOTH_SHARED of the larger (the overlap is most
 * of the bar), else gold / blue by which reaches further; strength by the
 * level's size (the bar's length), levels under ZM_BOTH_MIN out. */
function levelClass(kind, X, b) {
  const steps = v => Math.max(1, Math.round(v * ZM_SMAP_STEPS)) / ZM_SMAP_STEPS;
  if (kind === 'ratio') {
    const q = X.q[b], k = X.k[b];
    if (!(k >= ZM_RATIO_MIN) || Math.abs(q) < ZM_SMAP_MIN) return null;
    return { side: q > 0 ? 'size' : 'count', f: steps(Math.abs(q)) * (0.35 + 0.65 * Math.max(1, Math.round(Math.sqrt(k) * ZM_RMAP_CROWD)) / ZM_RMAP_CROWD) };
  }
  if (kind === 'diff') {
    const r = X.r[b];
    if (Math.abs(r) < ZM_SMAP_MIN) return null;
    return { side: r > 0 ? 'size' : 'count', f: steps(Math.abs(r)) };
  }
  const mm = X.mm[b];
  if (!(mm >= ZM_BOTH_MIN)) return null;
  return { side: X.o[b] >= ZM_BOTH_SHARED ? 'shared' : X.r[b] > 0 ? 'size' : 'count', f: steps(mm) };
}

/** The size step's two POCs, as of the current bar, for a family (D: the
 * size snapshot with its levelData): { size: b, count: b } — the level
 * where the family's histogram is most gold and the one where it's most
 * blue (or null each). Ratio: the largest |log ratio| weighted by crowding
 * as its strength is (unquantized, so one level wins), levels under
 * ZM_RATIO_MIN of the most crowded out. Difference: the largest |size −
 * count|. Both shapes: each distribution's own peak — size's (gold) and
 * count's (blue). */
function sizePocs(kind, D) {
  const out = { size: null, count: null };
  if (kind === 'both') {
    for (let b = 0; b < D.ce.length; b++) {
      if (out.size == null || D.cv[b] > D.cv[out.size]) out.size = b;
      if (out.count == null || D.ce[b] > D.ce[out.count]) out.count = b;
    }
    return out;
  }
  let bs = 0, bc = 0;
  for (let b = 0; b < D.ce.length; b++) {
    let v;
    if (kind === 'ratio') {
      if (!(D.k[b] >= ZM_RATIO_MIN) || Math.abs(D.q[b]) < ZM_SMAP_MIN) continue;
      v = D.q[b] * (0.35 + 0.65 * Math.sqrt(D.k[b]));
    } else {
      if (Math.abs(D.r[b]) < ZM_SMAP_MIN) continue;
      v = D.r[b];
    }
    if (v > bs) { bs = v; out.size = b; }
    if (-v > bc) { bc = -v; out.count = b; }
  }
  return out;
}

/** The Ichimoku cloud at bar t from highs H and lows L, using data up to
 * bar t − shift only (so it's drawn up to shift bars past the last one): {
 * a (senkou span A: the average of the tenkan and kijun — the midpoints of
 * the last 9 and 26 bars' ranges — shift bars earlier), b (span B: the
 * 52-bar midpoint then) }, or null before there are enough bars. */
function ichimokuAt(H, L, t, last) {
  const [nt, nk, nb, sh] = ZM_ICHI, end = t - sh;
  if (end < nb - 1 || end > last) return null;
  const mid = n => { let hi = -Infinity, lo = Infinity; for (let j = end - n + 1; j <= end; j++) { hi = Math.max(hi, H[j]); lo = Math.min(lo, L[j]); } return (hi + lo) / 2; };
  return { a: (mid(nt) + mid(nk)) / 2, b: mid(nb) };
}

/** The blue POC of a size row (levelData arrays with lo, step): the middle
 * of its most blue level by the ratio (the log ratio weighted by crowding,
 * as sizePocs's) — the recent, light crowd's cost basis — or null. */
function bluePoc(R) {
  let best = -1, bv = 0;
  for (let b = 0; b < R.q.length; b++) {
    if (!(R.k[b] >= ZM_RATIO_MIN) || R.q[b] > -ZM_SMAP_MIN) continue;
    const v = -R.q[b] * (0.35 + 0.65 * Math.sqrt(R.k[b]));
    if (v > bv) { bv = v; best = b; }
  }
  return best < 0 ? null : R.lo + (best + 0.5) * R.step;
}

/** The gold zone of a size row (levelData arrays with lo, step): the run of
 * ratio-gold levels around the most gold one (as sizePocs's ratio POC: the
 * log ratio weighted by crowding) — { lo, hi } in price — or null without one. */
function goldZone(R) {
  let best = -1, bv = 0;
  for (let b = 0; b < R.q.length; b++) {
    if (!(R.k[b] >= ZM_RATIO_MIN) || R.q[b] < ZM_SMAP_MIN) continue;
    const v = R.q[b] * (0.35 + 0.65 * Math.sqrt(R.k[b]));
    if (v > bv) { bv = v; best = b; }
  }
  if (best < 0) return null;
  const gold = b => levelClass('ratio', R, b)?.side === 'size';
  let b0 = best, b1 = best;
  while (b0 > 0 && gold(b0 - 1)) b0--;
  while (b1 < R.q.length - 1 && gold(b1 + 1)) b1++;
  return { lo: R.lo + b0 * R.step, hi: R.lo + (b1 + 1) * R.step };
}

/** The size step's aVWAPs views: a line's style on level b of X (levelData
 * arrays) in a family, with weight w (the volume since its candle) against
 * the mean weight M — an rgba() string: gold for a heavier-than-average
 * aVWAP on a gold level, blue for a lighter one on a blue level, pink for
 * any on a shared level, stronger the stronger the level; else null (left out). */
function zoneLineStyle(kind, X, b, w, M) {
  const c = levelClass(kind, X, b);
  if (!c) return null;
  if (c.side === 'size' ? !(w > M) : c.side === 'count' ? !(w < M) : false) return null;
  return `rgba(${ZM_SIDE_RGB[c.side]},${(ZM_AV_ALPHA[0] + (ZM_AV_ALPHA[1] - ZM_AV_ALPHA[0]) * c.f).toFixed(3)})`;
}

/** Runs of levels above half the densest in a dens array: [[b0, b1, peak]]. */
function mounds(d, max) {
  const out = [];
  for (let b = 0; b < d.length; b++) {
    if (!(d[b] > max / 2)) continue;
    let e = b, m = b;
    while (e + 1 < d.length && d[e + 1] > max / 2) { e++; if (d[e] > d[m]) m = e; }
    out.push([b, e, m]);
    b = e;
  }
  return out;
}

export class ZoneMapPrimitive {
  constructor(cm) {
    this._cm = cm;
    this._tape = null;      // { a, engine, rows: [{ lo, step, t: Float32Array (dens / max), b0, b1 }] } — as of each candle
    this._snap = new Map(); // entry id → { key, data } — the as-of-top steps
    const renderer = { draw: target => this._draw(target) };
    this._views = [{ renderer: () => renderer, zOrder: () => 'bottom' }];
  }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._request = requestUpdate; }
  detached() { this._chart = this._series = this._request = null; }
  paneViews() { return this._views; }
  update() { this._request?.(); }

  /** The per-candle distributions from a to top, cached per anchor and
   * extended as replay moves on (each as of its own candle, so they never change). */
  _rows(e, a, top) {
    let T = this._tape;
    if (!T || T.a !== a || T.engine !== e || T.bars !== e._bars) T = this._tape = { a, engine: e, bars: e._bars, rows: [] };
    for (let t = a + T.rows.length; t <= top; t++) {
      const P = fanDensity(e, a, t, true, true);
      if (!P || !(P.max > 0)) { T.rows.push(null); continue; }
      const n = P.dens.length, tt = new Float32Array(n), u = new Float32Array(n);
      // u: each level's rising share (densUp / dens) — for the tape's direction view.
      for (let b = 0; b < n; b++) { tt[b] = P.dens[b] / P.max; u[b] = P.dens[b] > 0 ? P.densUp[b] / P.dens[b] : 0.5; }
      let b0 = 0, b1 = n - 1;
      while (b0 < n && tt[b0] < 0.01) b0++;
      while (b1 > b0 && tt[b1] < 0.01) b1--;
      T.rows.push({ lo: P.lo, step: P.step, t: tt, u, b0, b1 });
    }
    return T.rows;
  }

  /** The entry id of the tape at chart-local (x, y) as last drawn — inside
   * its span, within the nearest candle's distribution — or null. */
  hitTest(x, y) { return this.hitPart(x, y)?.id ?? null; }

  /** What's at chart-local (x, y) as last drawn: { id, part } — part 'hist'
   * (the size step's histogram), 'box' (another click target), 'span' (the
   * size step's map / aVWAPs: inside its span, within the nearest candle's
   * distribution) or 'tape' — or null. */
  hitPart(x, y) {
    for (const g of this._clickGeo ?? []) if (x >= g.x0 - 4 && x <= g.x1 + 4 && y >= g.y0 && y <= g.y1) return { id: g.id, part: g.size ? 'hist' : 'box' };
    if (!this._chart || !this._series) return null;
    const within = G => {
      const i = Math.round(this._chart.timeScale().coordinateToLogical(x) ?? NaN);
      if (!(i >= G.a && i <= G.top)) return false;
      const R = G.rows[i - G.a];
      if (!R) return false;
      const p = this._series.coordinateToPrice(y);
      return p != null && p >= R.lo + R.b0 * R.step && p <= R.lo + (R.b1 + 1) * R.step;
    };
    for (const G of [...(this._sizeGeos ?? [])].reverse()) if (within(G)) return { id: G.id, part: 'span' };
    for (const G of [...(this._pinchGeos ?? [])].reverse()) if (G.fans.some(within)) return { id: G.id, part: 'pinch' };
    // The osc step: on the gold band (or the cloud, when shown) at the nearest candle.
    const O = this._oscGeo;
    if (O) {
      const t = Math.round(this._chart.timeScale().coordinateToLogical(x) ?? NaN), p = this._series.coordinateToPrice(y);
      if (t >= O.a && p != null) {
        const z = t <= O.top ? O.O.zones[t - O.a] : null, c = O.ichi ? ichimokuAt(O.H, O.L, t, O.top) : null;
        if ((z && p >= z.lo && p <= z.hi) || (c && p >= Math.min(c.a, c.b) && p <= Math.max(c.a, c.b))) return { id: O.id, part: 'osc' };
      }
    }
    return this._tapeGeo && within(this._tapeGeo) ? { id: this._tapeGeo.id, part: 'tape' } : null;
  }

  /** A hover tooltip for the size step's histogram at chart-local (x, y):
   * what the view shows, and its reading at the level under the mouse —
   * or null if not over one. */
  tooltipAt(x, y) {
    const g = (this._clickGeo ?? []).find(g => g.size && x >= g.x0 - 4 && x <= g.x1 + 4 && y >= g.y0 && y <= g.y1);
    if (!g) return this._oscTooltipAt(x, y);
    if (!this._series) return null;
    const { D, view, kind } = g.size, p = this._series.coordinateToPrice(y);
    const b = p == null ? -1 : Math.floor((p - D.lo) / D.step);
    const pct = v => `${(v * 100).toFixed(1)}%`;
    let here = '';
    if (b >= 0 && b < D.ce.length && (D.ce[b] > 0 || D.cv[b] > 0)) {
      const c = D.ce[b], v = D.cv[b];
      const share = `${pct(c)} of the aVWAPs, ${pct(v)} of the shares`;
      if (kind === 'ratio') {
        const r = c > 0 ? v / c : Infinity;
        here = `${p.toFixed(2)}: ${Number.isFinite(r) ? r.toFixed(2) + '×' : '—'} — ` +
          (r > 1 ? 'heavier than average (older money)' : r < 1 ? 'lighter than average (newer crowd)' : 'average') + ` · ${share}`;
      } else if (kind === 'both') {
        const C = levelClass('both', D, b);
        here = `${p.toFixed(2)}: ${share} — ` + (!C ? 'thin' : C.side === 'shared' ? 'shared: count and size agree (pink)'
          : C.side === 'size' ? 'size reaches further (heavy money)' : 'count reaches further (a light crowd)');
      } else {
        const d = v - c;
        here = `${p.toFixed(2)}: ${d >= 0 ? '+' : '−'}${(Math.abs(d) * 100).toFixed(2)} pts — ` +
          (d > 0 ? 'more shares than aVWAPs (heavy)' : d < 0 ? 'more aVWAPs than shares (light)' : 'even') + ` · ${share}`;
      }
    }
    const lines = {
      gold: 'The map\'s gold alone — as of each candle, only the levels where the aVWAPs were heavier than average (the older, heavier cost basis); the blue left out.',
      now: 'Its aVWAPs making today\'s zones: on gold levels the heavier-than-average ones, on blue the lighter ones, on pink all of them — each from its candle to now.',
      time: 'Its aVWAPs judged at every candle, as the map is — blue while young or on a light level, gold once heavy on a heavy one, pink on a shared one.',
    };
    const what = {
      rmap: 'Ratio map — size ÷ count as of each candle: gold where the aVWAPs at a price were heavier than average, blue lighter.',
      map: 'Difference map — size − count as of each candle: gold where the shares bunched more than the aVWAPs, blue the reverse.',
      bmap: 'Both-shapes map — count (every aVWAP once) and size (each by the volume since its candle) as of each candle: pink where they share a level, gold where size reaches further (heavy money), blue where count does (a light crowd).',
    };
    const fam = { ratio: 'Ratio (size ÷ count)', diff: 'Difference (size − count)', both: 'Both shapes (pink / gold / blue)' }[kind];
    const mode = ZM_SIZE_VIEWS[view]?.[1];
    const head = mode === 'map' ? what[view] : `${fam} — ${lines[mode] ?? ''}`;
    // What the histogram's bars encode, by family.
    const enc = {
      ratio: 'Bar length: how far the aVWAPs at the price are from average weight (size ÷ count, full at 3× or ⅓×). Brightness: how crowded the price is (its share of the aVWAPs), so thin levels fade. Gold heavier, blue lighter.',
      diff: 'Bar length: size share − count share (full at the largest either way). Brightness: the same difference again, so the biggest stand out. Gold more shares than aVWAPs, blue the reverse.',
      both: 'Bar length: each distribution\'s share at the price, on one scale (count and size from the same baseline). Brightness: only which part it is — magenta where the two overlap, fainter blue / gold for the longer one\'s excess.',
    }[kind];
    // The both-shapes views wait longer (ZM_TIP_LONG_MS) — they're read by eye first.
    const lvl = D.lw ? `Levels: ${ZM_LEVEL_ATR[D.lw - 1]} ATR wide (Shift+click: ${D.lw < ZM_LEVEL_ATR.length ? `${ZM_LEVEL_ATR[D.lw]} ATR` : 'the fine levels'}).`
      : `Levels: fine (Shift+click: ${ZM_LEVEL_ATR[0]} ATR wide).`;
    return { text: [head, enc, lvl, here, 'Click here: the next histogram (ratio → difference → pink / gold / blue). Click the map or aVWAPs: the next view (map → gold only → today\'s aVWAPs → over time).'].filter(Boolean).join('\n'), ms: kind === 'both' ? ZM_TIP_LONG_MS : null };
  }

  _draw(target) {
    this._tapeGeo = null;
    this._clickGeo = [];
    this._sizeGeos = [];
    this._oscGeo = null;
    this._pinchGeos = [];
    const e = this._cm._engine, list = this._cm._zoneMapList ?? [];
    if (!e || !this._chart || !this._series) return;
    for (const Z of list) {
      if (Z.step === 'tape') this._drawTape(target, e, Z);
      else if (Z.step === 'persist') this._drawPersist(target, e, Z);
      else if (Z.step === 'size') this._drawSize(target, e, Z);
      else if (Z.step === 'confl') this._drawConfl(target, e, Z);
      else if (Z.step === 'osc') this._drawOsc(target, e, Z);   // (out of the cycle; code kept)
      else if (Z.step === 'gold') this._drawGold(target, e, Z);
      else if (Z.step === 'pinch') this._drawPinch(target, e, Z);
    }
  }

  _drawTape(target, e, Z) {
    const rows = this._rows(e, Z.a, Z.top), ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    const yOf = p => this._series.priceToCoordinate(p), half = ts.options().barSpacing / 2;
    const from = Math.max(Z.a, Math.floor(range.from) - 1), to = Math.min(Z.top, Math.ceil(range.to) + 1);
    // A level's tone, quantized (so neighbors merge into runs) and its fill:
    // purple / orange — +k orange, -k indigo, 0 none; direction (Z.dirTape,
    // a click) — rising share → teal / grey / red, density → strength.
    // Direction view (Z.dirTape, a click): every level teal / grey / red by
    // its aVWAPs' rising share; the zones (above half the densest) strong
    // (ZM_DIR_ZONE_ALPHA, rising with density), the gaps faint
    // (ZM_DIR_GAP_ALPHA) — a clear step at the half line, as orange / purple's.
    const tone = Z.dirTape
      ? (t, u) => (t < ZM_DIR_MIN ? 0
        : t > 0.5 ? `${Math.round((u - 0.5) * 2 * ZM_DIR_STEPS)}|z${Math.round((t - 0.5) * 2 * ZM_ZONE_STEPS)}`
        : `${Math.round((u - 0.5) * 2 * ZM_DIR_STEPS)}|g${Math.round(t * 2 * ZM_TAPE_STEPS)}`)
      : t => (t > 0.5 ? Math.round((t - 0.5) * 2 * ZM_TAPE_STEPS) : -Math.round((0.5 - t) * 2 * ZM_TAPE_STEPS));
    const fill = k => {
      if (typeof k === 'string') {
        const [d, q] = k.split('|'), w = Math.abs(Number(d)) / ZM_DIR_STEPS, to = Number(d) >= 0 ? ZM_UP_RGB : ZM_DN_RGB;
        const rgb = ZM_GREY_RGB.map((g, i) => Math.round(g + (to[i] - g) * w)).join(',');
        // Zones: finer steps and a curve (ZM_ZONE_GAMMA) so the densest cores stand out from a zone's shoulders.
        const z = q[0] === 'z', f0 = Number(q.slice(1)) / (z ? ZM_ZONE_STEPS : ZM_TAPE_STEPS);
        const f = z ? Math.pow(f0, ZM_ZONE_GAMMA) : f0, A = z ? ZM_DIR_ZONE_ALPHA : ZM_DIR_GAP_ALPHA;
        return `rgba(${rgb},${(A[0] + (A[1] - A[0]) * f).toFixed(3)})`;
      }
      return k > 0 ? `rgba(${ZM_ORANGE},${(ZM_TAPE_ALPHA[0] * k / ZM_TAPE_STEPS).toFixed(3)})`
        : `rgba(${ZM_INDIGO},${(ZM_TAPE_ALPHA[1] * -k / ZM_TAPE_STEPS).toFixed(3)})`;
    };
    this._tapeGeo = { id: Z.id, a: Z.a, top: Z.top, rows };
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      for (let i = from; i <= to; i++) {
        const R = rows[i - Z.a], x = ts.logicalToCoordinate(i);
        if (!R || x == null) continue;
        let b = R.b0;
        while (b <= R.b1) {
          const k = tone(R.t[b], R.u[b]);
          let e2 = b;
          while (e2 + 1 <= R.b1 && tone(R.t[e2 + 1], R.u[e2 + 1]) === k) e2++;
          if (k !== 0) {
            const ya = yOf(R.lo + (e2 + 1) * R.step), yb = yOf(R.lo + b * R.step);
            if (ya != null && yb != null) {
              ctx.fillStyle = fill(k);
              ctx.fillRect(x - half, ya, half * 2, yb - ya);
            }
          }
          b = e2 + 1;
        }
      }
      ctx.restore();
    });
  }

  /** Zone peak tracks from a to top (see 'persist'). */
  _tracks(e, Z) {
    const rows = this._rows(e, Z.a, Z.top), atrA = e._getAtr(ATR_N);
    const T = this._tape;
    if (T.trackTop === Z.top && T.tracks) return T.tracks;
    const tracks = [];
    let live = [];
    for (let t = Z.a; t <= Z.top; t++) {
      const R = rows[t - Z.a];
      const peaks = R ? mounds(R.t, 1).map(([, , m]) => R.lo + (m + 0.5) * R.step) : [];
      const tol = ZM_LINK_ATR * (atrA[t] > 0 ? atrA[t] : (R ? R.step * 4 : 0));
      const next = [], used = new Set();
      for (const p of peaks) {
        let best = null;
        for (const tr of live) {
          if (used.has(tr)) continue;
          const d = Math.abs(tr.pts.at(-1)[1] - p);
          if (d <= tol && (!best || d < Math.abs(best.pts.at(-1)[1] - p))) best = tr;
        }
        if (best) { used.add(best); best.pts.push([t, p]); next.push(best); }
        else { const tr = { start: t, pts: [[t, p]] }; tracks.push(tr); next.push(tr); }
      }
      live = next;
    }
    T.trackTop = Z.top; T.tracks = tracks;
    return tracks;
  }

  _drawPersist(target, e, Z) {
    // A tape click view: the tape's columns stay the click target (hitTest).
    this._tapeGeo = { id: Z.id, a: Z.a, top: Z.top, rows: this._rows(e, Z.a, Z.top) };
    const tracks = this._tracks(e, Z), ts = this._chart.timeScale(), yOf = p => this._series.priceToCoordinate(p);
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = `rgba(${ZM_ORANGE},0.85)`;
      for (const tr of tracks) {
        if (tr.pts.length < ZM_MIN_TRACK) continue;
        for (let k = 1; k < tr.pts.length; k++) {
          const [t0, p0] = tr.pts[k - 1], [t1, p1] = tr.pts[k];
          const x0 = ts.logicalToCoordinate(t0), x1 = ts.logicalToCoordinate(t1), y0 = yOf(p0), y1 = yOf(p1);
          if (x0 == null || x1 == null || y0 == null || y1 == null) continue;
          const age = Math.min(1, (t1 - tr.start) / ZM_AGE_FULL);
          ctx.lineWidth = ZM_LINE_W[0] + (ZM_LINE_W[1] - ZM_LINE_W[0]) * age;
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        }
      }
      ctx.restore();
    });
  }

  _snapFor(e, Z, kind, make) {
    const key = `${Z.a}|${Z.top}`, slot = `${Z.id}|${kind}`;   // one per entry and kind (the size step keeps two widths)
    let s = this._snap.get(slot);
    if (!s || s.key !== key || s.engine !== e) this._snap.set(slot, s = { key, engine: e, data: make() });
    return s.data;
  }

  _drawSize(target, e, Z) {
    // Two snapshots: the fine levels (D) for the aVWAPs and the map, and the
    // chosen width's (H, Shift+click, ZM_LEVEL_ATR) for the histogram and its
    // POCs only — wide levels would make the lines coarse and choppy.
    const lw = Z.levelW ?? 0;
    const snap = lw => this._snapFor(e, Z, `size${lw}`, () => {
      const Pe = fanDensity(e, Z.a, Z.top, true, false), Pv = fanDensity(e, Z.a, Z.top, false, false);
      if (!Pe || !Pv || !(Pe.sum > 0) || !(Pv.sum > 0)) return null;
      // Each as shares, on levels of the chosen width.
      const G = regroup(Pe.lo, Pe.step, Pe.dens.map(x => x / Pe.sum), Pv.dens.map(x => x / Pv.sum), this._levelWidth(e, Z.top, lw));
      const ce = Array.from(G.ce), cv = Array.from(G.cv);
      const diff = cv.map((x, b) => x - ce[b]);
      let m = 0, mx = 0;
      for (let b = 0; b < diff.length; b++) { m = Math.max(m, Math.abs(diff[b])); mx = Math.max(mx, ce[b], cv[b]); }
      // The mean weight (volume since its candle) over the aVWAPs, for the aVWAPs views.
      const cv0 = e._cumVol, vol0 = c => (c > 0 ? cv0[c - 1] : 0);
      let ws = 0, wn = 0;
      for (let c = Z.a; c <= Z.top; c++) { const w = cv0[Z.top] - vol0(c); if (w > 0) { ws += w; wn++; } }
      return { lo: G.lo, step: G.step, diff, m, ce, cv, mx, wMean: wn ? ws / wn : 0, lw, ...levelData(ce, cv) };
    });
    const D = snap(0), H = lw ? snap(lw) : D;
    if (!D || !(D.m > 0) || !H || !(H.m > 0)) return;
    const ts = this._chart.timeScale(), yOf = p => this._series.priceToCoordinate(p);
    const xr = ts.logicalToCoordinate(Z.top);
    if (xr == null) return;
    const xs = xr + ZM_HIST_GAP + ts.options().barSpacing;
    const W = Math.max(24, Math.min(ZM_HIST_W, ts.width() - xs - 40));
    // The view: its family (which histogram) and its mode (the map over time,
    // the aVWAPs making today's zones, or those judged at every candle).
    const view = ZM_SIZE_VIEWS[Z.sizeView] ? Z.sizeView : ZM_SIZE_LEGACY[Z.sizeView] ?? 'rmap';   // opens on the ratio over-time map
    const [kind, mode] = ZM_SIZE_VIEWS[view];
    // For hitTest (a click steps the view): the histogram's box, drawn or not.
    const yT = yOf(H.lo + H.diff.length * H.step), yB = yOf(H.lo);
    if (yT != null && yB != null) this._clickGeo.push({ id: Z.id, x0: xs, x1: xs + W, y0: Math.min(yT, yB), y1: Math.max(yT, yB), size: { D: H, view, kind } });
    // …and the map / aVWAPs across the span (a click there steps the mode).
    this._sizeGeos.push({ id: Z.id, a: Z.a, top: Z.top, rows: this._sizeRows(e, Z.a, Z.top) });
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      if (mode === 'map' || mode === 'gold') this._drawSizeMap(ctx, e, Z, kind, mode === 'gold');
      else if (mode === 'now') this._drawSizeAvwaps(ctx, e, Z, D, kind);
      else this._drawSizeAvwapsOverTime(ctx, e, Z, kind);
      // Today's histogram of the family, beside the current candle.
      const row = b => {
        const ya = yOf(H.lo + (b + 1) * H.step), yb = yOf(H.lo + b * H.step);
        if (ya == null || yb == null) return null;
        const a = Math.round(ya);
        return [a, Math.max(a + 1, Math.round(yb))];
      };
      if (kind === 'diff') {
        // Size minus count: gold where the shares bunch more than the
        // aVWAPs do, blue where the aVWAPs bunch more than the shares.
        for (let b = 0; b < H.diff.length; b++) {
          const r = H.diff[b] / H.m;
          if (Math.abs(r) < 0.02) continue;
          const R = row(b);
          if (!R) continue;
          ctx.fillStyle = `rgba(${r > 0 ? ZM_SIZE_RGB : ZM_COUNT_RGB},${(0.25 + 0.6 * Math.abs(r)).toFixed(3)})`;
          ctx.fillRect(xs, R[0], Math.abs(r) * W, R[1] - R[0]);
        }
      } else if (kind === 'both') {
        // The two distributions themselves, one scale, both bars from xs:
        // where they overlap (the shorter one's length) magenta; the longer
        // one's excess blue if it's count, gold if it's size.
        for (let b = 0; b < H.ce.length; b++) {
          const lc = H.ce[b] / H.mx * W, lv = H.cv[b] / H.mx * W;
          if (Math.max(lc, lv) < 0.5) continue;
          const R = row(b);
          if (!R) continue;
          const lo = Math.min(lc, lv), h = R[1] - R[0];
          if (lo > 0) { ctx.fillStyle = `rgba(${ZM_BOTH_OVERLAP_RGB},${ZM_BOTH_ALPHA[0]})`; ctx.fillRect(xs, R[0], lo, h); }
          if (lc > lv) { ctx.fillStyle = `rgba(${ZM_BOTH_COUNT_RGB},${ZM_BOTH_ALPHA[1]})`; ctx.fillRect(xs + lo, R[0], lc - lo, h); }
          else if (lv > lc) { ctx.fillStyle = `rgba(${ZM_BOTH_SIZE_RGB},${ZM_BOTH_ALPHA[2]})`; ctx.fillRect(xs + lo, R[0], lv - lo, h); }
        }
      } else {
        // The imbalance: size share ÷ count share at each price — the
        // average weight of the aVWAPs there against the average overall
        // (the difference is count share × (this − 1): this without the
        // crowding). Log scale, one-sided: gold where the
        // aVWAPs are heavier than average (older, more volume behind them),
        // blue where lighter (newer); full at ZM_RATIO_FULL× either way.
        // Opacity by the count share, so thin levels fade; levels under
        // ZM_RATIO_MIN of the most crowded left out (their ratio is noise).
        let cmax = 0;
        for (const x of H.ce) cmax = Math.max(cmax, x);
        const full = Math.log(ZM_RATIO_FULL);
        for (let b = 0; b < H.ce.length; b++) {
          const k = H.ce[b] / cmax;
          if (!(k >= ZM_RATIO_MIN)) continue;
          const R = row(b);
          if (!R) continue;
          const r = Math.max(-1, Math.min(1, Math.log(H.cv[b] / H.ce[b]) / full)), len = Math.abs(r) * W;
          if (len < 0.5) continue;
          ctx.fillStyle = `rgba(${r > 0 ? ZM_SIZE_RGB : ZM_COUNT_RGB},${(0.2 + 0.7 * Math.sqrt(k)).toFixed(3)})`;
          ctx.fillRect(xs, R[0], len, R[1] - R[0]);
        }
      }
      this._drawSizePocs(ctx, Z, H, kind, xs, W);
      ctx.restore();
    });
  }

  /** The family's gold and blue POCs (sizePocs): each its one bar on
   * the histogram lit solid at its own length (at least ZM_POC_MIN_H px
   * tall), so it reads as a single clear level. Both on one level: that bar
   * split lengthwise, gold then blue. */
  _drawSizePocs(ctx, Z, D, kind, xs, W) {
    const P = sizePocs(kind, D), yOf = p => this._series.priceToCoordinate(p);
    const full = Math.log(ZM_RATIO_FULL);
    // A level's bar length in the family's histogram (as drawn above), for its side.
    const lenOf = (b, side) => kind === 'both' ? (side === 'size' ? D.cv[b] : D.ce[b]) / D.mx * W
      : kind === 'diff' ? Math.abs(D.diff[b] / D.m) * W
      : Math.abs(Math.max(-1, Math.min(1, Math.log(D.cv[b] / D.ce[b]) / full))) * W;
    const sides = ['size', 'count'].filter(k => P[k] != null);
    const bars = new Map();   // level → its sides
    for (const side of sides) bars.set(P[side], [...(bars.get(P[side]) ?? []), side]);
    for (const [b, ss] of bars) {
      const ya = yOf(D.lo + (b + 1) * D.step), yb = yOf(D.lo + b * D.step);
      if (ya == null || yb == null) continue;
      const h = Math.max(ZM_POC_MIN_H, yb - ya), y = Math.round((ya + yb) / 2 - h / 2);
      const L = Math.max(3 * ss.length, ...ss.map(sd => lenOf(b, sd))), seg = L / ss.length;
      ss.forEach((sd, j) => {
        ctx.fillStyle = `rgba(${sd === 'size' ? ZM_SIZE_RGB : ZM_COUNT_RGB},1)`;
        ctx.fillRect(Math.round(xs + j * seg), y, Math.round(xs + (j + 1) * seg) - Math.round(xs + j * seg), Math.round(h));
      });
    }
  }

  /** The size step's aVWAPs view for a family (kind — the map's
   * histogram: 'ratio', 'diff' or 'both'): the aVWAPs that make today's
   * zones, each drawn from its candle to now. A level is gold, blue or (both
   * shapes) pink as that family's histogram beside it draws it (levelClass).
   * Of the aVWAPs ending on a gold level, only the ones heavier than the
   * average aVWAP (more volume since their candle) are drawn, in gold —
   * those are what pull the level gold; the lighter ones there dilute it. Of
   * those on a blue level, only the lighter ones, in blue. On a pink
   * (shared) level, all of them, in pink: count and size agree there, so
   * every aVWAP makes it. The rest are left out. Each line's strength is its
   * level's, so the strongest zones' aVWAPs stand out; their slopes show
   * which way each zone's cost basis is moving. */
  _drawSizeAvwaps(ctx, e, Z, D, kind) {
    if (!(D.wMean > 0)) return;
    const cv = e._cumVol;
    const styleKey = (end, c) => {
      const b = Math.floor((end - D.lo) / D.step);
      if (!(b >= 0 && b < D.ce.length)) return null;
      return zoneLineStyle(kind, D, b, cv[Z.top] - (c > 0 ? cv[c - 1] : 0), D.wMean);
    };
    drawAvwapFan(ctx, this._chart, this._series, e, Z.top, [{ from: Z.a, hide: (end, c) => styleKey(end, c) == null }], undefined,
      { styleOf: styleKey });
  }

  /** The size step's aVWAPs over time for a family (kind, as
   * _drawSizeAvwaps): the same test, made at every candle as the map makes
   * its columns — each aVWAP, at each candle, against that candle's
   * distribution (_sizeRows: its level's class in the family) and that
   * candle's mean weight (the volume since each candle, averaged over the
   * aVWAPs then). So a line is blue while it's young or sits on a light
   * level, turns gold once it has aged into a heavy one (pink while on a
   * shared level), and is left out where it's none: the lines agree with
   * the map, and a line turning gold shows when that cost basis became the
   * heavy money. Long spans thinned to ZM_AV_MAX lines; only the candles on
   * screen are drawn. */
  _drawSizeAvwapsOverTime(ctx, e, Z, kind) {
    const rows = this._sizeRows(e, Z.a, Z.top), ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    const cv = e._cumVol, cp = e._cumPV, vol0 = c => (c > 0 ? cv[c - 1] : 0), pv0 = c => (c > 0 ? cp[c - 1] : 0);
    const xFrom = Math.max(Z.a, Math.floor(range.from) - 1), xTo = Math.min(Z.top, Math.ceil(range.to) + 1);
    if (xTo < xFrom) return;
    // Each candle's mean weight: the average over c = a … j of cv[j] − vol0(c),
    // from a running sum of vol0.
    const M = new Float64Array(Z.top - Z.a + 1);
    let s0 = 0;
    for (let j = Z.a; j <= Z.top; j++) { s0 += vol0(j); const n = j - Z.a + 1; M[j - Z.a] = cv[j] - s0 / n; }
    const paths = new Map(), pathFor = k => paths.get(k) ?? paths.set(k, new Path2D()).get(k);
    const stride = Math.max(1, Math.ceil((Z.top - Z.a + 1) / ZM_AV_MAX));
    for (let c = Z.a; c <= Z.top; c += stride) {
      let prev = null, prevKey = null;   // the last point, and the style its segment was in
      for (let j = Math.max(c, xFrom); j <= xTo; j++) {
        const w = cv[j] - vol0(c);
        if (!(w > 0)) continue;
        const p = (cp[j] - pv0(c)) / w;
        const x = ts.logicalToCoordinate(j), y = this._series.priceToCoordinate(p);
        if (x == null || y == null) { prev = null; continue; }
        const R = rows[j - Z.a];
        let key = null;
        if (R) {
          const b = Math.floor((p - R.lo) / R.step);
          if (b >= 0 && b < R.q.length) key = zoneLineStyle(kind, R, b, w, M[j - Z.a]);
        }
        // A segment takes the style of the candle it ends on.
        if (key && prev) { const P = pathFor(key); if (prevKey !== key || !prev.on) P.moveTo(prev.x, prev.y); P.lineTo(x, y); }
        prev = { x, y, on: !!key && !!prev };
        prevKey = key;
      }
    }
    ctx.save();
    ctx.lineWidth = 1;
    for (const [style, path] of paths) { ctx.strokeStyle = style; ctx.stroke(path); }
    ctx.restore();
  }

  /** Size vs count per candle as of it (no lookahead), cached per anchor and
   * extended as replay advances: each row the difference of the
   * volume-weighted and equal-weight shares, scaled by that row's largest
   * |difference| (r, −1 … 1), with the level data the three families read
   * (levelData: q, k, mm, o), over the levels either distribution reaches. */
  _sizeRows(e, a, top, lw = 0) {
    // One tape per anchor (a few kept), so Shift+D and Shift+B's gold step
    // over different anchors don't rebuild each other's.
    this._sizeTapes ??= new Map();
    let T = this._sizeTapes.get(a);
    if (!T || T.engine !== e || T.bars !== e._bars) {
      T = { a, engine: e, bars: e._bars, raw: [], der: new Map() };
      this._sizeTapes.delete(a);
      this._sizeTapes.set(a, T);
      while (this._sizeTapes.size > ZM_SIZE_TAPES) this._sizeTapes.delete(this._sizeTapes.keys().next().value);
    }
    // The fine shares per candle, once; each level width's rows derived from them.
    for (let t = a + T.raw.length; t <= top; t++) {
      const Pe = fanDensity(e, a, t, true, false), Pv = fanDensity(e, a, t, false, false);
      T.raw.push(!Pe || !Pv || !(Pe.sum > 0) || !(Pv.sum > 0) ? null
        : { t, lo: Pe.lo, step: Pe.step, ce: Float32Array.from(Pe.dens, x => x / Pe.sum), cv: Float32Array.from(Pv.dens, x => x / Pv.sum) });
    }
    let rows = T.der.get(lw);
    if (!rows) T.der.set(lw, rows = []);
    for (let i = rows.length; i < T.raw.length; i++) {
      const F = T.raw[i];
      if (!F) { rows.push(null); continue; }
      const G = regroup(F.lo, F.step, F.ce, F.cv, this._levelWidth(e, F.t, lw));
      const L = levelData(G.ce, G.cv);
      if (!(L.m > 0)) { rows.push(null); continue; }
      const n = G.ce.length, on = b => L.mm[b] >= 0.01;
      let b0 = 0, b1 = n - 1;
      while (b0 < n && !on(b0)) b0++;
      while (b1 > b0 && !on(b1)) b1--;
      rows.push({ lo: G.lo, step: G.step, ...L, b0, b1 });
    }
    return rows;
  }

  /** The size step's level width at candle t for width step lw (Shift+click,
   * ZM_LEVEL_ATR): that × ATR(14) as of t, or 0 (the fine levels). */
  _levelWidth(e, t, lw) {
    if (!lw) return 0;
    const atr = e._getAtr(ATR_N)[t];
    return Number.isFinite(atr) && atr > 0 ? ZM_LEVEL_ATR[Math.min(lw, ZM_LEVEL_ATR.length) - 1] * atr : 0;
  }

  /** A Shift+click on a size step (its histogram or its map / aVWAPs):
   * entry id, or null — chart.js steps its level width. */
  sizeHitAt(x, y) {
    const h = this.hitPart(x, y);
    return h && (h.part === 'hist' || h.part === 'span') ? h.id : null;
  }

  /** The size step's over-time map for a family (kind, see levelClass): a
   * column per candle, each level in its class color as of that candle —
   * ratio / difference: gold (heavier, older money) or blue (lighter,
   * newer); both shapes: pink where count and size share the level, gold
   * where size reaches further, blue where count does — stronger the
   * stronger the level in that column; runs of the same quantized tone
   * merged, weak levels left out. */
  _drawSizeMap(ctx, e, Z, kind, goldOnly = false) {
    const rows = this._sizeRows(e, Z.a, Z.top), ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    const yOf = p => this._series.priceToCoordinate(p), half = ts.options().barSpacing / 2;
    const from = Math.max(Z.a, Math.floor(range.from) - 1), to = Math.min(Z.top, Math.ceil(range.to) + 1);
    const tone = (R, b) => { const c = levelClass(kind, R, b); return c && (!goldOnly || c.side === 'size') ? `${c.side}|${c.f.toFixed(3)}` : null; };
    for (let i = from; i <= to; i++) {
      const R = rows[i - Z.a], x = ts.logicalToCoordinate(i);
      if (!R || x == null) continue;
      let b = R.b0;
      while (b <= R.b1) {
        const k = tone(R, b);
        let e2 = b;
        while (e2 + 1 <= R.b1 && tone(R, e2 + 1) === k) e2++;
        if (k) {
          const ya = yOf(R.lo + (e2 + 1) * R.step), yb = yOf(R.lo + b * R.step);
          if (ya != null && yb != null) {
            const [side, f] = k.split('|');
            ctx.fillStyle = `rgba(${ZM_SIDE_RGB[side]},${(ZM_SMAP_ALPHA[0] + (ZM_SMAP_ALPHA[1] - ZM_SMAP_ALPHA[0]) * Number(f)).toFixed(3)})`;
            ctx.fillRect(x - half, ya, half * 2, yb - ya);
          }
        }
        b = e2 + 1;
      }
    }
  }

  /** The ratio map's gold alone (Shift+B's gold step, avwap_knots.js), from
   * anchor a to bar top, on ctx (media space): a column per candle, each
   * level where the aVWAPs are heavier than average (the heavy, older cost
   * basis) in gold, as _drawSizeMap's ratio map draws it, as of that candle;
   * the blue left out. With rgbOf (a slope in ATR per bar → an 'r,g,b'),
   * each run of gold levels takes the color of the aVWAPs that make it
   * instead: the volume-weighted mean step, that candle, of the
   * heavier-than-average aVWAPs ending in the run (± a level) — gold where
   * none do. */
  drawGoldFill(ctx, e, a, top, rgbOf = null, baseRgb = ZM_SIZE_RGB) {
    if (!this._chart || !this._series || !e?._cumVol) return;
    const rows = this._sizeRows(e, a, top), ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    const yOf = p => this._series.priceToCoordinate(p), half = ts.options().barSpacing / 2;
    const from = Math.max(a, Math.floor(range.from) - 1), to = Math.min(top, Math.ceil(range.to) + 1);
    const tone = (R, b) => { const c = levelClass('ratio', R, b); return c?.side === 'size' ? c.f : null; };
    const slopes = rgbOf ? this._goldSlopes(e, a) : null;
    for (let i = from; i <= to; i++) {
      const R = rows[i - a], x = ts.logicalToCoordinate(i);
      if (!R || x == null) continue;
      const runs = slopes ? slopes(i, R, tone) : null;
      let b = R.b0;
      while (b <= R.b1) {
        const f = tone(R, b);
        let e2 = b;
        while (e2 + 1 <= R.b1 && tone(R, e2 + 1) === f) e2++;
        if (f != null) {
          const ya = yOf(R.lo + (e2 + 1) * R.step), yb = yOf(R.lo + b * R.step);
          if (ya != null && yb != null) {
            const sl = runs?.find(r => b >= r.b0 && b <= r.b1)?.sl;
            const A = sl != null ? ZM_TINT_ALPHA : ZM_SMAP_ALPHA;   // tinted: a firmer floor, so the class reads even on weak gold
            ctx.fillStyle = `rgba(${sl != null ? rgbOf(sl) : baseRgb},${(A[0] + (A[1] - A[0]) * f).toFixed(3)})`;
            ctx.fillRect(x - half, ya, half * 2, yb - ya);
          }
        }
        b = e2 + 1;
      }
    }
  }

  /** drawGoldFill's tints, cached per anchor: a function (t, R the size row
   * at t, tone) → [{ b0, b1, sl }] — each run of gold levels at candle t,
   * with sl the volume-weighted mean step (t − 1 → t, in ATR as of t) of
   * the aVWAPs from a … t heavier than that candle's average whose value
   * at t lies in the run (± a level), or null when none does. */
  _goldSlopes(e, a) {
    let G = this._goldSlopeCache;
    if (!G || G.a !== a || G.engine !== e || G.bars !== e._bars) G = this._goldSlopeCache = { a, engine: e, bars: e._bars, at: new Map() };
    const cv = e._cumVol, cp = e._cumPV, atrA = e._getAtr(ATR_N);
    const val = (c, j) => { const w = cv[j] - (c > 0 ? cv[c - 1] : 0); return w > 0 ? (cp[j] - (c > 0 ? cp[c - 1] : 0)) / w : null; };
    return (t, R, tone) => {
      if (G.at.has(t)) return G.at.get(t);
      const runs = [];
      for (let b = R.b0; b <= R.b1; b++) {
        if (tone(R, b) == null) continue;
        let e2 = b;
        while (e2 + 1 <= R.b1 && tone(R, e2 + 1) != null) e2++;
        runs.push({ b0: b, b1: e2, sw: 0, ss: 0, sl: null });
        b = e2;
      }
      const atr = atrA[t];
      if (runs.length && t > a && atr > 0) {
        let ws = 0, wn = 0;
        for (let c = a; c <= t; c++) { const w = cv[t] - (c > 0 ? cv[c - 1] : 0); if (w > 0) { ws += w; wn++; } }
        const M = wn ? ws / wn : 0;
        for (let c = a; c < t; c++) {
          const w = cv[t] - (c > 0 ? cv[c - 1] : 0);
          if (!(w > M)) continue;
          const v = val(c, t), v0 = val(c, t - 1);
          if (v == null || v0 == null) continue;
          const b = Math.floor((v - R.lo) / R.step);
          const r = runs.find(r => b >= r.b0 - 1 && b <= r.b1 + 1);
          if (r) { r.sw += w; r.ss += w * (v - v0) / atr; }
        }
        for (const r of runs) r.sl = r.sw > 0 ? r.ss / r.sw : null;
      }
      G.at.set(t, runs);
      return runs;
    };
  }

  /** The gold-zone oscillation, from the entry's anchor to its top, each
   * candle against the gold zone as of that candle (no lookahead):
   *  - the zone (goldZone on the ZM_OSC_LW-wide levels): lo / hi per candle;
   *  - visits: price enters the zone (a candle overlapping it) from one side
   *    and leaves — a rejection when it leaves the way it came, a
   *    pass-through when it leaves through the other side (or jumps across
   *    without touching it);
   *  - legs: between visits, the furthest price got from the zone's edge,
   *    in ATR (as of that candle);
   *  - per candle, over the last ZM_OSC_WIN candles: visits, rejections,
   *    pass-throughs, the median leg excursion (the legs that ended there
   *    and the one under way), the zone's drift (its middle's range, in
   *    ATR) and stability 1 / (1 + drift), and the score visits ×
   *    excursion × stability.
   * Cached per anchor and top. */
  _oscData(e, Z) {
    return this._snapFor(e, Z, 'osc', () => {
      const rows = this._sizeRows(e, Z.a, Z.top, ZM_OSC_LW), atrA = e._getAtr(ATR_N), H = e._highs, L = e._lows;
      const n = Z.top - Z.a + 1, zones = new Array(n).fill(null), visits = [], legs = [], per = new Array(n).fill(null);
      // The cost-basis Ichimoku: the blue POC per candle, and where it
      // crossed through the gold zone (from below it to above: up; the
      // reverse: down — a pass through, not a touch).
      const blues = new Array(n).fill(null), crosses = [];
      let bside = null;
      let side = null, from = null, leg = null;   // the side price is on, the side a visit came from, the leg under way
      for (let i = 0; i < n; i++) {
        const t = Z.a + i, R = rows[i], z = R ? goldZone(R) : null;
        zones[i] = z;
        const bp = R ? bluePoc(R) : null;
        blues[i] = bp;
        if (z && bp != null) {
          const bs = bp > z.hi ? 1 : bp < z.lo ? -1 : 0;
          if (bs && bside && bs !== bside) crosses.push({ t, dir: bs, p: bp });
          if (bs) bside = bs;
        }
        const atr = atrA[t] > 0 ? atrA[t] : (R ? R.step * 4 : NaN);
        if (z && Number.isFinite(atr)) {
          const pos = L[t] > z.hi ? 'above' : H[t] < z.lo ? 'below' : 'in';
          if (pos === 'in') {
            if (!from && side) { from = side; if (leg) { leg.tEnd = t; legs.push(leg); leg = null; } }
          } else {
            if (from) { visits.push({ t, from, to: pos, type: pos === from ? 'rej' : 'pass' }); from = null; }
            else if (side && pos !== side) {   // across without touching it
              if (leg) { leg.tEnd = t; legs.push(leg); leg = null; }
              visits.push({ t, from: side, to: pos, type: 'pass' });
            }
            if (leg && leg.side !== pos) { leg.tEnd = t; legs.push(leg); leg = null; }
            side = pos;
            leg ??= { side: pos, ext: 0, tExt: t, yExt: null, yEdge: null, tEnd: null };
            const ext = pos === 'above' ? (H[t] - z.hi) / atr : (z.lo - L[t]) / atr;
            if (ext >= leg.ext) Object.assign(leg, { ext, tExt: t, yExt: pos === 'above' ? H[t] : L[t], yEdge: pos === 'above' ? z.hi : z.lo });
          }
        }
        // The window's numbers as of t.
        const w0 = t - ZM_OSC_WIN + 1, inW = x => x >= w0 && x <= t;
        const vw = visits.filter(v => inW(v.t));
        const ex = legs.filter(g => inW(g.tEnd)).map(g => g.ext);
        if (leg && leg.ext > 0) ex.push(leg.ext);
        ex.sort((p, q) => p - q);
        const med = ex.length ? (ex.length % 2 ? ex[(ex.length - 1) / 2] : (ex[ex.length / 2 - 1] + ex[ex.length / 2]) / 2) : 0;
        let mlo = Infinity, mhi = -Infinity;
        for (let j = Math.max(0, i - ZM_OSC_WIN + 1); j <= i; j++) if (zones[j]) { const m = (zones[j].lo + zones[j].hi) / 2; mlo = Math.min(mlo, m); mhi = Math.max(mhi, m); }
        const drift = Number.isFinite(atr) && mhi >= mlo ? (mhi - mlo) / atr : NaN, stab = Number.isFinite(drift) ? 1 / (1 + drift) : 0;
        per[i] = { visits: vw.length, rej: vw.filter(v => v.type === 'rej').length, pass: vw.filter(v => v.type === 'pass').length,
          exc: med, drift, stab, score: vw.length * med * stab };
      }
      if (leg) legs.push(leg);   // the one under way (tEnd null)
      return { zones, visits, legs, per, blues, crosses };
    });
  }

  /** The gold-zone oscillation step ('osc', _oscData): the gold zone as of
   * each candle as a faint gold band; each visit's end marked — a rejection
   * as a teal ▲ under the candle (it came from above and held) or a red ▼
   * over it (from below), a pass-through as an off-white ◆ at the zone;
   * each leg's furthest point as a dotted line from the zone's edge; and the
   * current numbers (over the last ZM_OSC_WIN candles) right of the current
   * candle. Hover the band for any candle's numbers. A click on the band
   * steps Z.ichi: the Ichimoku cloud under it (ichimokuAt; faded while its
   * windows reach before the anchor), to compare the time-based equilibrium
   * with this volume-based one → the cost-basis Ichimoku (the blue POC as
   * of each candle as a line over the gold zone, dots where it crossed
   * through it — Ichimoku's fast line vs its cloud, from cost basis) → both
   * → off. */
  _drawOsc(target, e, Z) {
    const O = this._oscData(e, Z);
    const ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange(), yOf = p => this._series.priceToCoordinate(p);
    if (!range) return;
    const half = ts.options().barSpacing / 2, xOf = t => ts.logicalToCoordinate(t);
    const from = Math.max(Z.a, Math.floor(range.from) - 1), to = Math.min(Z.top, Math.ceil(range.to) + 1);
    // The click cycle (Z.ichi): 0 off, 1 the classic cloud, 2 the cost-basis Ichimoku, 3 both.
    const classic = Z.ichi === 1 || Z.ichi === 3, costBasis = Z.ichi === 2 || Z.ichi === 3;
    this._oscGeo = { id: Z.id, a: Z.a, top: Z.top, O, ichi: classic, cbi: costBasis, H: e._highs, L: e._lows };
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      // With a click (Z.ichi): the Ichimoku cloud, under the band, from the
      // anchor to ZM_ICHI's shift past the current candle (known by then).
      // Faded (ZM_ICHI_EARLY) where its windows still reach before the
      // anchor — there it describes price before the anchor, the gold zone after.
      if (classic) {
        const H = e._highs, L = e._lows, last = Z.top, early = t => t < Z.a + ZM_ICHI[2] + ZM_ICHI[3] - 1;
        const edges = { A: [new Path2D(), new Path2D()], B: [new Path2D(), new Path2D()] };   // [early, full]
        let prev = null;
        for (let t = from; t <= Math.min(Z.top + ZM_ICHI[3], Math.ceil(range.to) + 1); t++) {
          const c = ichimokuAt(H, L, t, last), x = xOf(t);
          const ya = c && yOf(c.a), yb = c && yOf(c.b);
          if (!c || x == null || ya == null || yb == null) { prev = null; continue; }
          const f = early(t) ? ZM_ICHI_EARLY : 1, k = early(t) ? 0 : 1;
          ctx.fillStyle = `rgba(${c.a >= c.b ? ZM_ICHI_UP : ZM_ICHI_DN},${(ZM_ICHI_ALPHA[0] * f).toFixed(3)})`;
          ctx.fillRect(x - half, Math.min(ya, yb), half * 2, Math.max(1, Math.abs(yb - ya)));
          if (prev) {
            edges.A[k].moveTo(prev.x, prev.ya); edges.A[k].lineTo(x, ya);
            edges.B[k].moveTo(prev.x, prev.yb); edges.B[k].lineTo(x, yb);
          }
          prev = { x, ya, yb };
        }
        ctx.lineWidth = 1;
        [ZM_ICHI_EARLY, 1].forEach((f, k) => {
          ctx.strokeStyle = `rgba(${ZM_ICHI_UP},${(ZM_ICHI_ALPHA[1] * f).toFixed(3)})`; ctx.stroke(edges.A[k]);
          ctx.strokeStyle = `rgba(${ZM_ICHI_DN},${(ZM_ICHI_ALPHA[1] * f).toFixed(3)})`; ctx.stroke(edges.B[k]);
        });
      }
      ctx.fillStyle = `rgba(${ZM_SIZE_RGB},${ZM_OSC_BAND_ALPHA})`;
      for (let t = from; t <= to; t++) {
        const z = O.zones[t - Z.a], x = xOf(t);
        if (!z || x == null) continue;
        const ya = yOf(z.hi), yb = yOf(z.lo);
        if (ya != null && yb != null) ctx.fillRect(x - half, ya, half * 2, Math.max(1, yb - ya));
      }
      // The cost-basis Ichimoku: the blue POC (the recent crowd's cost
      // basis) as of each candle, over the gold zone (the heavy older one),
      // broken where it jumps; dots where it crossed through the zone.
      if (costBasis) {
        const atrA = e._getAtr(ATR_N), path = new Path2D();
        let prev = null;
        for (let t = from; t <= to; t++) {
          const bp = O.blues[t - Z.a], x = xOf(t), y = bp != null ? yOf(bp) : null;
          if (y == null || x == null) { prev = null; continue; }
          const jump = prev && Math.abs(bp - prev.p) > ZM_CBI_JUMP * (atrA[t] > 0 ? atrA[t] : Infinity);
          if (prev && !jump) path.lineTo(x, y); else path.moveTo(x, y);
          prev = { p: bp };
        }
        ctx.lineWidth = ZM_CBI_W;
        ctx.strokeStyle = `rgba(${ZM_COUNT_RGB},${ZM_CBI_ALPHA})`;
        ctx.stroke(path);
        for (const c of O.crosses) {
          if (c.t < from || c.t > to) continue;
          const x = xOf(c.t), y = yOf(c.p);
          if (x == null || y == null) continue;
          ctx.fillStyle = `rgba(${(c.dir > 0 ? ZM_UP_RGB : ZM_DN_RGB).join(',')},1)`;
          ctx.beginPath(); ctx.arc(x, y, ZM_CBI_DOT, 0, Math.PI * 2); ctx.fill();
        }
      }
      // Each leg's furthest point: a dotted line from the zone's edge.
      ctx.strokeStyle = ZM_OSC_EXC;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      for (const g of O.legs) {
        if (g.yExt == null || g.ext < ZM_OSC_EXC_MIN || g.tExt < from || g.tExt > to) continue;
        const x = xOf(g.tExt), y0 = yOf(g.yEdge), y1 = yOf(g.yExt);
        if (x == null || y0 == null || y1 == null) continue;
        ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, y0); ctx.lineTo(Math.round(x) + 0.5, y1); ctx.stroke();
      }
      ctx.setLineDash([]);
      // The visits' ends.
      const s = ZM_OSC_MARK, H = e._highs, L = e._lows;
      for (const v of O.visits) {
        if (v.t < from || v.t > to) continue;
        const x = xOf(v.t);
        if (x == null) continue;
        if (v.type === 'rej') {
          const up = v.from === 'above', y = yOf(up ? L[v.t] : H[v.t]);
          if (y == null) continue;
          const tip = up ? y + ZM_OSC_GAP : y - ZM_OSC_GAP, base = tip + (up ? 1 : -1) * s * 1.6;
          ctx.fillStyle = `rgba(${up ? ZM_UP_RGB.join(',') : ZM_DN_RGB.join(',')},0.95)`;
          ctx.beginPath(); ctx.moveTo(x, tip); ctx.lineTo(x - s, base); ctx.lineTo(x + s, base); ctx.closePath(); ctx.fill();
        } else {
          const z = O.zones[v.t - Z.a], y = z ? yOf((z.lo + z.hi) / 2) : null;
          if (y == null) continue;
          ctx.fillStyle = ZM_OSC_PASS;
          ctx.beginPath(); ctx.moveTo(x, y - s); ctx.lineTo(x + s, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s, y); ctx.closePath(); ctx.fill();
        }
      }
      ctx.restore();
    });
  }

  /** The pinch step: the gold of two fans — the anchor's, and its pinch
   * partner's (avwap_density.js pinchPair: anchored at a low, the highest
   * high since; at a high, the lowest low since; moving with new extremes) —
   * each candle as of that candle, every run of gold teal where its heavy
   * aVWAPs are rising, red where falling (pinchRgb: two colors, no grades),
   * and both anchors' own aVWAPs over it, teal / red the same way
   * (ZM_PINCH_BASE_*). Clicks on a cloud step its view (see below: flat
   * amber bands → bands teal / red → orange detail). Z.side:
   * which end the anchor is. */
  _drawPinch(target, e, Z) {
    if (!(Z.top > Z.a) || !e._highs) return;
    const { hi, lo } = pinchPair(e, Z.a, Z.top, Z.side ?? 'hi');
    const partner = (Z.side ?? 'hi') === 'lo' ? hi : lo;
    const ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    const from = Math.max(Z.a, Math.floor(range.from) - 1), to = Math.min(Z.top, Math.ceil(range.to) + 1);
    const fans = [Z.a, ...(partner > Z.a && partner < Z.top ? [partner] : [])];
    this._pinchGeos.push({ id: Z.id, fans: fans.map(a => ({ a, top: Z.top, rows: this._sizeRows(e, a, Z.top) })) });
    // Clicks (Z.pinchView, ZM_PINCH_VIEWS): null the angle-tinted clouds →
    // 'amber' each fan's gold zone as the gold-zone step draws it (the run of
    // gold levels around its most gold one, each candle as of that candle) as
    // a flat amber band, so where the two overlap reads brighter → 'band'
    // those bands teal / red by whether their heavy aVWAPs rise or fall →
    // 'orange' the detailed clouds (every gold level, by its strength) in
    // plain orange, the overlap brighter.
    const view = Z.pinchView ?? null;
    const half = ts.options().barSpacing / 2;
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      if (view === 'amber' || view === 'band') {
        fans.forEach((a, k) => {
          const O = this._oscData(e, { id: `${Z.id}|pinch${k}`, a, top: Z.top });
          for (let t = Math.max(a, from); t <= to; t++) {
            const z = O.zones[t - a], x = ts.logicalToCoordinate(t);
            if (!z || x == null) continue;
            const ya = this._series.priceToCoordinate(z.hi), yb = this._series.priceToCoordinate(z.lo);
            if (ya == null || yb == null) continue;
            const sl = view === 'band' ? this._bandSlope(e, a, t, z) : null;
            ctx.fillStyle = sl != null ? `rgba(${pinchRgb(sl)},${ZM_PINCH_BAND_ALPHA})` : `rgba(${ZM_SIZE_RGB},${ZM_OSC_BAND_ALPHA})`;
            ctx.fillRect(x - half, ya, half * 2, Math.max(1, yb - ya));
          }
        });
      } else if (view === 'orange') {
        for (const a of fans) this.drawGoldFill(ctx, e, a, Z.top, null, ZM_PINCH_ORANGE);
      } else {
        ctx.globalAlpha = ZM_PINCH_FILL_ALPHA;
        for (const a of fans) this.drawGoldFill(ctx, e, a, Z.top, pinchRgb);
        ctx.globalAlpha = 1;
      }
      for (const c of [Z.a, partner]) if (c < Z.top) strokeAngledAvwap(ctx, this._chart, this._series, e, c, from, to, ZM_PINCH_BASE_ALPHA, ZM_PINCH_BASE_W, pinchLineColor);
      ctx.restore();
    });
  }

  /** The gold step: opens on the flat version, for a background, or — a
   * click (Z.goldView 'detail') — the ratio map's gold alone (drawGoldFill). The flat one: the gold zone
   * (the run of gold levels around the most gold one, as of each candle, as
   * _oscData finds it) as one smooth, even, faint band with no levels and no
   * columns, so other indicators read over it. */
  _drawGold(target, e, Z) {
    const ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    this._pinchGeos.push({ id: Z.id, fans: [{ a: Z.a, top: Z.top, rows: this._sizeRows(e, Z.a, Z.top) }] });
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      if (Z.goldView === 'detail') { this.drawGoldFill(ctx, e, Z.a, Z.top); return; }
      const O = this._oscData(e, { id: `${Z.id}|gold`, a: Z.a, top: Z.top });
      const from = Math.max(Z.a, Math.floor(range.from) - 1), to = Math.min(Z.top, Math.ceil(range.to) + 1);
      // Its edges smoothed causally (an EMA over the bars so far, from the
      // anchor on, restarting after a gap): the raw edges step by whole
      // levels and flicker as a level crosses the gold threshold —
      // quantization, not information. Nothing uses later bars.
      const sm = [];
      let hi = null, lo = null;
      for (let t = Z.a; t <= to; t++) {
        const z = O.zones[t - Z.a];
        if (!z) { hi = lo = null; sm.push(null); continue; }
        hi = hi == null ? z.hi : hi + ZM_GOLD_FLAT_EMA * (z.hi - hi);
        lo = lo == null ? z.lo : lo + ZM_GOLD_FLAT_EMA * (z.lo - lo);
        sm.push({ hi, lo });
      }
      const runs = [];
      let run = null;
      for (let t = from; t <= to; t++) {
        const z = sm[t - Z.a], x = ts.logicalToCoordinate(t);
        const ya = z && x != null ? this._series.priceToCoordinate(z.hi) : null, yb = z && x != null ? this._series.priceToCoordinate(z.lo) : null;
        if (ya == null || yb == null) { run = null; continue; }
        if (!run) runs.push(run = []);
        run.push([x, ya, yb]);
      }
      const V = ZM_GOLD_VIEWS.find(v => v.id === (Z.goldView ?? null)) ?? ZM_GOLD_VIEWS[0];
      const rgb = V.rgb ?? zmGrey();
      ctx.save();
      ctx.fillStyle = `rgba(${rgb},${V.a})`;
      ctx.strokeStyle = `rgba(${rgb},${V.edge ?? 0})`; ctx.lineWidth = 1; ctx.lineJoin = 'round';
      for (const r of runs) {
        if (r.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(r[0][0], r[0][1]);
        for (const [x, ya] of r) ctx.lineTo(x, ya);
        for (let k = r.length - 1; k >= 0; k--) ctx.lineTo(r[k][0], r[k][2]);
        ctx.closePath(); ctx.fill();
        if (V.edge) {   // the two edges alone (not the ends), so the band reads as a pair of fine lines
          ctx.beginPath(); r.forEach(([x, ya], k) => (k ? ctx.lineTo(x, ya) : ctx.moveTo(x, ya))); ctx.stroke();
          ctx.beginPath(); r.forEach(([x, , yb], k) => (k ? ctx.lineTo(x, yb) : ctx.moveTo(x, yb))); ctx.stroke();
        }
      }
      ctx.restore();
    });
  }

  /** The volume-weighted mean step, t − 1 → t in ATR as of t, of the fan
   * from a's heavier-than-average aVWAPs whose value at t lies in zone z
   * ({ lo, hi }) — or null when none does. Cached per anchor, candle and zone. */
  _bandSlope(e, a, t, z) {
    let C = this._bandSlopeCache;
    if (!C || C.engine !== e || C.bars !== e._bars) C = this._bandSlopeCache = { engine: e, bars: e._bars, at: new Map() };
    const key = `${a}|${t}|${z.lo}|${z.hi}`;
    if (C.at.has(key)) return C.at.get(key);
    const cv = e._cumVol, cp = e._cumPV, atr = e._getAtr(ATR_N)[t];
    let out = null;
    if (t > a && atr > 0) {
      const w0 = c => cv[t] - (c > 0 ? cv[c - 1] : 0);
      let ws = 0, wn = 0;
      for (let c = a; c <= t; c++) { const w = w0(c); if (w > 0) { ws += w; wn++; } }
      const M = wn ? ws / wn : 0;
      let sw = 0, ss = 0;
      for (let c = a; c < t; c++) {
        const w = w0(c), w1 = cv[t - 1] - (c > 0 ? cv[c - 1] : 0);
        if (!(w > M) || !(w1 > 0)) continue;
        const q0 = c > 0 ? cp[c - 1] : 0, v = (cp[t] - q0) / w, v0 = (cp[t - 1] - q0) / w1;
        if (v < z.lo || v > z.hi) continue;
        sw += w; ss += w * (v - v0) / atr;
      }
      out = sw > 0 ? ss / sw : null;
    }
    C.at.set(key, out);
    if (C.at.size > 20000) C.at.clear();
    return out;
  }

  /** The osc step's hover text at chart-local (x, y): on the gold band, that
   * candle's numbers — or null. */
  _oscTooltipAt(x, y) {
    const G = this._oscGeo;
    if (!G || !this._chart || !this._series) return null;
    const t = Math.round(this._chart.timeScale().coordinateToLogical(x) ?? NaN);
    if (!(t >= G.a && t <= G.top)) return null;
    const z = G.O.zones[t - G.a], P = G.O.per[t - G.a], p = this._series.coordinateToPrice(y);
    if (!z || !P || p == null || p < z.lo || p > z.hi) return null;
    // With the cloud on: where it sits against the gold zone at this candle.
    const c = G.ichi ? ichimokuAt(G.H, G.L, t, G.top) : null;
    const cloudLine = !c ? '' : (() => {
      const lo = Math.min(c.a, c.b), hi = Math.max(c.a, c.b);
      return hi < z.lo ? 'Ichimoku cloud: below the gold zone here.' : lo > z.hi ? 'Ichimoku cloud: above the gold zone here.'
        : 'Ichimoku cloud: overlaps the gold zone here — time-based and volume-based equilibrium agree.';
    })();
    const bp = G.cbi ? G.O.blues[t - G.a] : null;
    const lastX = G.cbi ? [...G.O.crosses].reverse().find(c => c.t <= t) : null;
    const cbiLine = bp == null ? '' : `Cost-basis Ichimoku: the blue POC (the recent crowd's cost basis) is ${bp > z.hi ? 'above' : bp < z.lo ? 'below' : 'inside'} the gold zone` +
      (lastX ? `; it last crossed ${lastX.dir > 0 ? 'up' : 'down'} through it ${t - lastX.t} candles ago.` : '.');
    const early = G.ichi && t < G.a + ZM_ICHI[2] + ZM_ICHI[3] - 1 ? ' (faded: its windows still reach before the anchor, so it describes price before it)' : '';
    return { text: [
      'Gold-zone oscillation — the gold zone (heavy older cost basis, at its POC) as of this candle. ▲ / ▼: price came back to it and left the way it came (held); ◆: it went through. Dotted: the furthest price got between visits.',
      cloudLine && cloudLine + early,
      cbiLine,
      'Click: the Ichimoku cloud → the cost-basis Ichimoku → both → off.',
    ].filter(Boolean).join('\n'), ms: null };
  }

  _drawConfl(target, e, Z) {
    const D = this._snapFor(e, Z, 'confl', () => {
      const P = fanDensity(e, Z.a, Z.top, true, false), h = e._vpHistogram(Z.a, Z.top, ZM_VP_BINS);
      if (!P || !(P.max > 0) || !h) return null;
      let vmax = 0;
      for (const v of h.bins) vmax = Math.max(vmax, v);
      const av = mounds(P.dens, P.max).map(([b0, b1]) => [P.lo + b0 * P.step, P.lo + (b1 + 1) * P.step]);
      const vp = mounds(h.bins, vmax).map(([b0, b1]) => [h.priceMin + b0 * h.binSize, h.priceMin + (b1 + 1) * h.binSize]);
      // Both: the overlaps of the two sets of intervals.
      const both = [];
      for (const [a0, a1] of av) for (const [v0, v1] of vp) { const lo = Math.max(a0, v0), hi = Math.min(a1, v1); if (hi > lo) both.push([lo, hi]); }
      // The liquidity vs volume profile on the same span (the click view).
      const L = e.liqVolProfile?.(Z.a, Z.top, ZM_VP_BINS) ?? null;
      // LVNs: the gaps between two volume mounds (not the tails outside
      // them) — the levels price crossed quickly between two traded areas —
      // and the aVWAP zones' overlaps with them (the click view 'lvn').
      const lvn = [];
      for (let k = 1; k < vp.length; k++) if (vp[k][0] > vp[k - 1][1]) lvn.push([vp[k - 1][1], vp[k][0]]);
      const avLvn = [];
      for (const [a0, a1] of av) for (const [g0, g1] of lvn) { const lo = Math.max(a0, g0), hi = Math.min(a1, g1); if (hi > lo) avLvn.push([lo, hi]); }
      return { av, vp, both, L, lvn, avLvn };
    });
    if (!D) return;
    const ts = this._chart.timeScale(), yOf = p => this._series.priceToCoordinate(p);
    const x0 = Math.max(0, ts.logicalToCoordinate(Z.a) ?? 0), xr = ts.logicalToCoordinate(Z.top);
    if (xr == null) return;
    const xs = xr + ZM_HIST_GAP + ts.options().barSpacing;
    const ldiv = Z.conflView === 'ldiv' && D.L, lvnView = Z.conflView === 'lvn';
    let ctx_ = null;
    const band = ([lo, hi], rgb, al, xa, xb) => {
      const ya = yOf(hi), yb = yOf(lo);
      if (ya == null || yb == null) return;
      ctx_.fillStyle = `rgba(${rgb},${al})`;
      ctx_.fillRect(xa, ya, xb - xa, Math.max(1, yb - ya));
    };
    // For hitTest (a click swaps the views): each band across the span, and the strips / histogram.
    const rect = ([lo, hi], xa, xb) => {
      const ya = yOf(hi), yb = yOf(lo);
      if (ya != null && yb != null) this._clickGeo.push({ id: Z.id, x0: xa, x1: xb, y0: Math.min(ya, yb), y1: Math.max(ya, yb) });
    };
    const sides = ldiv ? D.av : lvnView ? [...D.av, ...D.lvn] : [...D.av, ...D.vp];
    for (const I of sides) rect(I, x0, xr);
    if (sides.length) rect([Math.min(...sides.map(I => I[0])), Math.max(...sides.map(I => I[1]))], xs, xs + (ldiv ? ZM_STRIP_W + 3 + ZM_HIST_W : 3 * ZM_STRIP_W + 6));
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx_ = ctx;
      ctx.save();
      if (lvnView) {
        // aVWAP zones over low-volume nodes: the zones off-white, the LVNs
        // (gaps between two volume mounds) indigo as in purple / orange,
        // and where a zone sits in an LVN cyan — cost bases clustered where
        // little traded. Strips: aVWAP zones, LVNs, both.
        for (const I of D.av) band(I, ZM_AVONLY_RGB, ZM_BAND_ALPHA[1], x0, xr);
        for (const I of D.lvn) band(I, ZM_INDIGO, ZM_LVN_ALPHA[1], x0, xr);
        for (const I of D.avLvn) band(I, ZM_AVLVN_RGB, ZM_LVN_ALPHA[0], x0, xr);
        for (const I of D.av) band(I, ZM_AVONLY_RGB, 0.85, xs, xs + ZM_STRIP_W);
        for (const I of D.lvn) band(I, ZM_INDIGO, 0.85, xs + ZM_STRIP_W + 3, xs + 2 * ZM_STRIP_W + 3);
        for (const I of D.avLvn) band(I, ZM_AVLVN_RGB, 1, xs + 2 * ZM_STRIP_W + 6, xs + 3 * ZM_STRIP_W + 6);
      } else if (!ldiv) {
        // aVWAP zones off-white, volume mounds orange (as the VP's mounds), both magenta.
        for (const I of D.av) band(I, ZM_AVONLY_RGB, ZM_BAND_ALPHA[1], x0, xr);
        for (const I of D.vp) band(I, ZM_VOLONLY_RGB, ZM_BAND_ALPHA[2], x0, xr);
        for (const I of D.both) band(I, ZM_BOTH_RGB, ZM_BAND_ALPHA[0], x0, xr);
        // The strips right of the current candle: aVWAP zones, volume mounds, then both.
        for (const I of D.av) band(I, ZM_AVONLY_RGB, 0.85, xs, xs + ZM_STRIP_W);
        for (const I of D.vp) band(I, ZM_VOLONLY_RGB, 0.85, xs + ZM_STRIP_W + 3, xs + 2 * ZM_STRIP_W + 3);
        for (const I of D.both) band(I, ZM_BOTH_RGB, 1, xs + 2 * ZM_STRIP_W + 6, xs + 3 * ZM_STRIP_W + 6);
      } else {
        // Liquidity vs volume: inside each aVWAP zone, every level in its
        // class color (yellow liquidity, grey volume, orange both) across the
        // span; right of the current candle, the aVWAP zones as an off-white
        // strip and the liquidity vs volume profile beside it.
        const L = D.L, inAv = p => D.av.some(([lo, hi]) => p >= lo && p < hi);
        for (let b = 0; b < L.cls.length; b++) {
          const c = L.cls[b];
          if (!c) continue;
          const lo = L.priceMin + b * L.binSize, hi = lo + L.binSize, rgb = L.rgb[c];
          if (inAv((lo + hi) / 2)) band([lo, hi], rgb, c === 2 ? ZM_LDIV_ALPHA[1] : ZM_LDIV_ALPHA[0], x0, xr);
          if (L.max > 0) band([lo, hi], rgb, c === 2 ? 0.35 : 0.6, xs + ZM_STRIP_W + 3, xs + ZM_STRIP_W + 3 + Math.abs(L.D[b]) / L.max * ZM_HIST_W);
        }
        for (const I of D.av) band(I, ZM_AVONLY_RGB, 0.85, xs, xs + ZM_STRIP_W);
      }
      ctx.restore();
    });
  }

}
