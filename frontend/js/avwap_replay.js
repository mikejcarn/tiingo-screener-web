/**
 * avwap_replay.js — client-side dynamic VWAP engine
 *
 * At each replay bar N this engine:
 *   - picks the most-recent max_peaks peaks from bars[0..N]
 *   - picks the most-recent max_valleys valleys from bars[0..N]
 *   - applies committed QQEMOD anchor events up to bar N
 * and renders one LineSeries per active anchor, growing in real time.
 *
 * VWAP values use pre-built cumulative sum arrays so each value is O(1).
 */

import { VolumeProfileSeries, heatmapCells, RGB_DEFAULT as VP_RGB_DEFAULT, RGB_LVN_DEFAULT as VP_RGB_LVN } from './volume_profile_series.js';

// Default colours — match col_styles.py palette
const C_PEAK   = 'rgba(239, 83, 80, 0.75)';   // red   — peaks
const C_VALLEY = 'rgba(38, 166, 154, 0.75)';   // teal  — valleys
// aVWAP_peaks/aVWAP_valleys' own 'styling' = 'shades_orange' — same tiered-
// by-opacity treatment as 'shades', just matching Volume Profile's own
// default color instead of this indicator's usual red/teal.
const ORANGE_RGB = VP_RGB_DEFAULT.split(',').map(Number);
// QQEMOD: bear zone anchor → teal line (bullish support level)
//         bull zone anchor → red  line (bearish resistance level)
const C_QQ_BEAR = 'rgba(38, 166, 154, 0.75)';
const C_QQ_BULL = 'rgba(239, 83, 80, 0.75)';

// Generic anchor pool colour / style config
// Each entry: [color, lineWidth, lineStyle]  (lineStyle: 0=solid, 1=dotted, 2=dashed)
const ANCHOR_POOL_STYLE = {
  ob_bull:    ['rgba(38,166,154,0.85)', 2, 0],
  ob_bear:    ['rgba(239,83,80,0.85)',  2, 0],
  bos_bull:   ['rgba(38,166,154,0.5)',  1, 0],
  bos_bear:   ['rgba(239,83,80,0.5)',   1, 0],
  choch_bull: ['rgba(38,166,154,0.9)',  1, 0],
  choch_bear: ['rgba(239,83,80,0.9)',   1, 0],
  gap_up:     ['rgba(38,166,154,0.5)',  1, 2],
  gap_dn:     ['rgba(239,83,80,0.5)',   1, 2],
  pmm_valley:      ['rgba(38,166,154,0.75)', 2, 0],
  pmm_peak:        ['rgba(239,83,80,0.75)',  2, 0],
  qqemod_bull:     ['rgba(239,83,80,0.9)',  3, 0],
  qqemod_bear:     ['rgba(38,166,154,0.9)', 3, 0],
  qqemod_bull_dot: ['rgba(239,83,80,0.7)',  2, 1],
  qqemod_bear_dot: ['rgba(38,166,154,0.7)', 2, 1],
  avwap_max:       ['rgba(255,0,0,1.0)',      3, 0],
  avwap_min:       ['rgba(0,255,255,0.85)',  3, 0],
};

// Curve-to-straight per-point coloring for peaks/valleys — JS port of
// calculate_avwap_straightening / avwap_curve_color (backend/indicators/
// indicators_list/aVWAP.py), since these lines are built live here rather
// than from stored columns like aVWAP_minmax's chained lines. See that
// module's docstrings for the full math rationale; kept numerically
// identical here (same peak-normalized-slope + cummax formula).
const CURVE_BULL_RGB          = [0, 255, 255];   // heatmap — defining move was upward
const CURVE_BEAR_RGB          = [255, 0, 0];     // heatmap — defining move was downward
const CURVE_SETTLE_RGB        = [45, 45, 52];    // heatmap — flattened (settled)
const CURVE_OPACITY_MAX_ALPHA = 0.85;
const CURVE_OPACITY_MIN_ALPHA = 0.30;
const CURVE_HOT_RGB = {
  peak:   [255, 0, 0],     // red_dark — same escalating-intensity step as the Python side
  valley: [0, 255, 255],   // aqua
};
const CURVE_BASE_RGB = {
  peak:   [239, 83, 80],   // matches C_PEAK
  valley: [38, 166, 154],  // matches C_VALLEY
};

// 'styling' values that color each point individually at reveal() time instead
// of tiering the whole line by config rank — see _anchorPoolStyle.
const _PER_POINT_STYLES = new Set(['curve_opacity', 'curve_heatmap', 'slope_gradient']);

// slope_gradient — colors each point by its own instantaneous ATR-normalized
// slope alone, no memory of the line's own history (contrast with curve_opacity/
// curve_heatmap above, which normalize against this line's own sharpest move so
// far). Reuses the same bull/bear/settle hues as the heatmap style so the two
// "diverging" modes read as visually related.
const SLOPE_UP_RGB   = CURVE_BULL_RGB;    // rising
const SLOPE_DOWN_RGB = CURVE_BEAR_RGB;    // falling
const SLOPE_FLAT_RGB = CURVE_SETTLE_RGB;  // ~zero slope
// Alpha scales with steepness too, not just hue — flat stretches fade toward
// near-transparent "holes" instead of solid gray blobs, so a glance at the
// line's opacity alone tells you whether anything is happening there. These
// are just fallback defaults used in load() when a config doesn't set its own
// slope_alpha_min/slope_alpha_max — see aVWAP_peaks.py/aVWAP_valleys.py's own
// param, which is what actually drives it per-config.
const SLOPE_ALPHA_MAX_DEFAULT = 0.85;
const SLOPE_ALPHA_MIN_DEFAULT = 0.15;

// Manually placed (click-to-anchor) aVWAP — amber, distinct from all auto anchors
const C_MANUAL = 'rgba(255,193,7,0.95)';
// Crossing scores (_crossScores / _crossScore — the Ctrl+. ranked fan and
// the fan-distribution candle modes): for an aVWAP (or average aVWAP), each
// bar after its anchor whose high–low range the line passes through is a
// crossing, through a wick (between the body and the high / low) or the
// body. 'vol' — the crossed bars' volume summed (the volume-profile / POC
// sense, as aVWAP_volume_fit's rank_by='volume'; older anchors have more
// bars to collect it, by design); 'wick' — wick crossings minus body
// crossings; 'volfrac' — crossed volume as a share of all volume since the
// anchor (as rank_by='volfrac'; needs MAXVOL_FRAC_MIN_SPAN bars after it, or
// a two-bar line would score 100%); 'wickfrac' — wicks as a share of all
// crossings (needs MAXWICK_FRAC_MIN_CROSS crossings).
const MAXVOL_FRAC_MIN_SPAN = 10;
const MAXWICK_FRAC_MIN_CROSS = 5;
// Shift+. — the average aVWAP alone: at each bar, the mean of the aVWAPs
// anchored at every candle from the anchor up to that bar (_fillAvgVwap —
// the '<' / Shift+M dotted line, the Alt+. fan's 'avg' mode), solid orange.
const C_AVG_ANCHOR     = 'rgba(255,165,0,0.9)';
const AVG_ANCHOR_WIDTH = 2;
// A second Shift+. adds dashed ±MANUAL_STDEV_MULTIPLES σ bands in its
// orange: σ of the price distribution the average is the mean of — the
// equal mix of every anchor's volume-weighted typical prices, so
// σ² = mean over anchors of (σₐ² + (aVWAPₐ − average)²): each aVWAP's own
// spread plus how far the aVWAPs fan out around their average.
const C_AVG_STDEV_RGB  = '255,165,0';
// Third press of '.' / Shift+.: the bands give way to the fan's shape —
// at each bar the lowest and highest of the aVWAPs anchored at every candle
// from the anchor up to it (what the Alt+. fan's lines would span) — for
// Shift+., of the average aVWAPs anchored at those candles (the Alt+. fan's
// 'avg' mode lines) — filled by FanShapePrimitive, no edge lines, the
// aVWAP / average line itself hidden (the cloud alone), colored by the σ
// zone each part of it falls in around the line (the aVWAP's own σ for '.', the
// average's for Shift+.): above the line teal (within 1σ) → aqua (1–2σ) →
// neon green (beyond 2σ); below it red → crimson → magenta.
const FAN_SIGMA_ZONE_RGB = [['38,166,154', '0,229,255', '57,255,20'], ['239,83,80', '220,20,60', '255,40,220']];
const FAN_SIGMA_ZONE_ALPHA = 0.3;
// Fourth press: the σ-space volume profile — a volume profile in the line's
// moving frame instead of in price. Each bar's range is converted to σ units
// around that bar's line, z = (price − line) / σ (the aVWAP and its σ for
// '.', the average aVWAP and its σ for Shift+.), and its volume spread
// evenly over that z range into SIGPROF_STEP-σ bins out to ±SIGPROF_Z (volume
// beyond is dropped). It shows where, relative to fair value and its spread,
// volume traded — a trend that smears the price profile can still pile its
// volume at, say, +0.5σ … +1σ. Drawn as a heatmap cloud: a band per bin
// following the line (aVWAP + z·σ at every bar), its opacity the bin's
// volume (up to SIGPROF_HEAT_ALPHA), in volume orange — busy bins read as
// glowing channels. The line itself is drawn (the centerline the bands are
// measured from).
// The first SIGPROF_WARMUP bars (σ still ≈ 0 there) are left out of the
// profile, and σ is floored at SIGPROF_SD_FLOOR_ATR × ATR(SIGPROF_ATR).
export const SIGPROF_Z           = 4;
export const SIGPROF_STEP        = 0.1;
const SIGPROF_HEAT_ALPHA  = 0.5;
// Value-area view (volume step only): clicking the profile (see
// PROFILE_CLICK_LINE_PX for which one a click picks) keeps only the bands inside the profile's value area
// (MANUAL_VP_VALUE_AREA_PCT of its volume, grown out from the POC bin toward
// the busier neighbor, as the price profiles) — the rest are dropped, no
// boundary lines. Click again to go back to every band. Per anchor, off by
// default. The POC bin is highlighted either way (SIGPROF_POC_ALPHA).
export const SIGPROF_POC_RGB     = '255,214,0';   // C_PROFILE_LINE_POC's yellow
const SIGPROF_POC_ALPHA   = 0.45;
// Every σ-space step (volume, liquidity vs volume, wick map, rejection vs
// acceptance) always marks its POC bin (sigmaPocBin): its band in
// SIGPROF_POC_RGB at SIGPROF_POC_ALPHA, no edge lines. Every '.' / Shift+.
// anchor, at any step of its cycle, has its candle drawn solid yellow
// (chart.js reveal, dotAnchors) so its origin is easy to find.
export const SIGPROF_WARMUP      = 5;
export const SIGPROF_SD_FLOOR_ATR = 0.5;
export const SIGPROF_ATR         = 14;
// Fifth press: the σ-space liquidity vs volume profile — the '<' profile's
// liquidity vs volume mode (LDIV_*) on the same σ bins: each bin's liquidity
// is the mean volume per ATR of range of the bars through it (overlap in σ
// weighted, shrunk by LIQ_PRIOR_VISITS bins' worth as in price), ranked
// against its volume — orange where both rank high (heavy and defended at
// that distance from the line), yellow where only liquidity does, faded
// grey where only volume does. Same bands and histogram, colored by class,
// opacity / length by the bin's score.
// Sixth press: the σ-space wick map — the '<' profile's wick map (WICK_*) on
// the same σ bins: each bar's upper wick, lower wick and body converted to σ
// around that bar's line separately, the wicks carrying the bar's volume ×
// their share of its range (the body nothing). Off-white bands, opacity by
// the bin's wick weight — as the Ctrl+, heatmap's wick mode.
// Split in two colors by which wick dominates the bin: its upper-wick share
// u (upper ÷ all wick weight there) shades from SIGWICK_LOWER_RGB (teal, u = 0:
// lower wicks only — buyers defending that distance from the line) through
// WICK_RGB (off-white, balanced) to SIGWICK_UPPER_RGB (red, u = 1: upper wicks
// only — sellers rejecting it); fully colored from SIGWICK_FULL away from ½.
// Upper wicks piling up below the line read as resistance under fair value,
// lower wicks above it as support over it. Opacity is still the total.
// Click views: clicking a σ-space step (its line, or a drawn band — see
// PROFILE_CLICK_LINE_PX) cycles entry.sigView (per anchor, reset to 0 on
// every step change), 0 → 1 → 2 → 0:
//   volume — all bands → value area (see SIGPROF_POC_RGB) → the POC alone;
//   wick map — monochrome (off-white by total wick weight) → the two-color
//     split above → net imbalance (see IMB_*);
//   rejection vs acceptance — monochrome → split by side → rejection +
//     acceptance → detrended (see "Rejection vs acceptance click views"), 0 → … → 3 → 0.
// Liquidity vs volume has no click views.
// Shift+click toggles any step's developing view (see SigmaProfilePrimitive).
// Seventh press: the σ-space rejection vs acceptance — the '<' profile's
// rejection vs acceptance (DIFF_*) on those σ bins: D = the bin's share of
// all wick weight − its share of all volume, cut to the rejection area
// (filterRejectionArea). Only rejection (D > 0) is drawn, off-white by D,
// the bins at or under DIFF_MIN_LENGTH of the largest faded to
// DIFF_FADED_ALPHA — as the Ctrl+, heatmap's rejection mode.
// Rejection vs acceptance click views (sigView): 1 split by side — the same
// bins, cut and fades, colored by the bin's upper-wick share as the split
// wick map (sigWickRgb): red where upper wicks did the rejecting
// (resistance), teal where lower wicks did (support); 2 rejection +
// acceptance — D unfiltered (no rejection-area cut, no fades), off-white
// where D > 0 (pushed away), volume orange where D < 0 (accepted: bodies
// trade there more than usual), opacity by |D| ÷ the largest |D| of either;
// 3 detrended — drawn as 2, but each bin's wick fraction is measured against
// its neighbourhood's instead of the whole profile's (see SIGDIFF_LOCAL_R).
// Wick fraction naturally rises away from the line (wicks sit at candle
// extremes, bodies near fair value), so against the whole profile the outer
// bins lean rejection and the inner ones acceptance just from distance.
// D_loc = (w_k − f_loc,k × v_k) ÷ W, f_loc,k = Σ w ÷ Σ v over the bins within
// SIGDIFF_LOCAL_R of k (wick weight w, volume v = wick + body, W all wick
// weight): rejection only where a bin is wick-heavier than the bins around
// it. Zones wider than the window flatten in their middle; the ±SIGPROF_Z
// edges have one-sided windows; D_loc doesn't sum to 0.
const SIGDIFF_LOCAL_R = 10;   // bins (0.1σ each) each side: ±1σ
// entry.sigMode: 'vol' | 'liq' | 'wick' | 'diff' — which σ-space step.
// aVWAP fan — an aVWAP anchored at every candle across a span (hovered
// candle → current bar, or a ','-marked range), each line growing to "now" or
// stopping at the range's end. Every candle is classified by SIGNIFICANCE:
// the largest of FAN_PV_WINDOWS at which it's still a peak/valley (same swing
// rule as peaks_valleys.py — high/low equal to its centered window's max/min;
// 0 for an in-between candle). Swings are scaled 0..1 within the fan (log of
// the window survived); that sets each line's opacity (FAN_ALPHA_MIN ..
// FAN_ALPHA_MAX) and, for the top swings, width — the significant swings
// carry the fan's structure, minor swings and in-between candles stay faint.
// Every candle gets a line unless that would exceed FAN_POINT_BUDGET points
// drawn per frame (lines × their length — drawing cost, the only reason to
// thin): then swings are kept first (most significant first) and in-between
// candles fill the remaining budget evenly. A full-chart fan of ~1,200 lines
// would otherwise take ~100ms+ to repaint on every pan/zoom.
// A repeat Alt+. cycles FAN_MODES: every line grey at one flat FAN_FLAT_ALPHA,
// 1px — the plain fan, where it starts; a click on it adds the special lines
// (the min/max aVWAPs in color, the fan's average aVWAP in amber) → amber
// (weighted) → peak red / valley teal, in-between grey (weighted, min/max
// aVWAPs highlighted) → every line colored point by point by its own slope
// (grey flat, teal rising, red falling) → off.
const C_MANUAL_RGB          = '255,193,7';
const C_PEAK_RGB            = '239,83,80';
const C_VALLEY_RGB          = '38,166,154';
const C_FAN_GREY_RGB        = '150,150,150';
const FAN_PV_WINDOWS        = [3, 5, 7, 10, 15, 20, 25, 35, 50, 75, 100, 150, 200, 300];
const FAN_POINT_BUDGET      = 400000;
const FAN_ALPHA_MIN         = 0.08;   // in-between candles
const FAN_ALPHA_SWING_MIN   = 0.18;   // the least significant swing
const FAN_ALPHA_MAX         = 0.8;    // the most significant swing
const FAN_WIDE_MIN          = 0.75;   // significance at/above which a line is 2px
const FAN_FLAT_ALPHA        = 0.3;    // every line's opacity in 'flat' mode
// 'flat' mode also draws the fan's average aVWAP: at each bar, the mean of
// every fan line that exists there (anchored at or before it).
const C_FAN_AVG             = `rgba(${C_MANUAL_RGB},1)`;
const FAN_AVG_WIDTH         = 2;
const C_FAN_FIRST_ABOVE     = 'rgba(57,255,20,1)';
const C_FAN_FIRST_BELOW     = 'rgba(255,40,220,1)';
const FAN_FIRST_WIDTH       = 2.5;
// 'slope' mode: each 1px segment by the line's slope into that bar, in ATR
// per bar (ATR FAN_SLOPE_ATR): grey and faint when flat, shading to teal
// rising / red falling and more opaque as it steepens, full at
// FAN_SLOPE_SCALE. Quantized to FAN_SLOPE_LEVELS steps each way so the fan
// strokes in a few batches.
const FAN_SLOPE_ATR         = 14;
const FAN_SLOPE_SCALE       = 0.1;
const FAN_SLOPE_LEVELS      = 8;
const FAN_SLOPE_ALPHA_MIN   = 0.15;
const FAN_SLOPE_ALPHA_MAX   = 0.6;
// 'avg' mode: every candle draws its own average aVWAP instead of its
// aVWAP — from that candle on, at each bar the mean of the aVWAPs anchored
// at every candle from it up to that bar (what a '<' profile's dotted line
// is, for its anchor) — colored by slope like 'slope', with the fan's
// first candle's own average aVWAP on top: neon green where the bar closed
// above it, magenta where below (the σ candle coloring's extremes).
const FAN_MODES             = ['flat', 'amber', 'pv', 'slope'];   // 'avg' taken out of the cycle (code kept): add it back to restore
// Volume-at-price bins for _stdevCloudData's histogram.
const FAN_VP_BINS         = 100;
// Ctrl+. 'rank' fan — the same full aVWAP set, every line ranked by how it
// scores on the max-volume / max-wick measures (see MAXVOL_FRAC_MIN_SPAN and
// _crossScores): the strongest stand out, the rest stay as faint context.
// FAN_RANK_MODES, one per press: 'vol' crossed volume → 'volfrac' crossed
// volume as a share of all volume since the anchor → 'wick' wick crossings
// minus body crossings → 'wickfrac' wicks as a share of all crossings →
// removed. Lines are ranked by percentile within the fan (robust to one
// outlier score); below the top FAN_RANK_TOP they shade from faint grey
// (weakest, FAN_RANK_ALPHA_MIN) toward the mode's color and opacity
// (FAN_RANK_ALPHA_MID) with rank², quantized into FAN_RANK_LEVELS batches;
// the top FAN_RANK_TOP (kept apart, see FAN_RANK_SEP_*) are drawn solid and wide on top. Lines that can't be
// scored in a share mode (too few bars / crossings) count as the weakest.
// Re-ranked every replay step.
// Then two on liquidity — volume per ATR of range, as the '<' profile's
// liquidity mode: each crossed bar's L = volume / (its range in ATR(LIQ_ATR_PERIOD),
// floored at FAN_LIQ_RANGE_FLOOR ATR). The profile spreads a bar's volume
// evenly over its range, so L is also the volume density right where the
// line crosses it. A pair, as 'vol' / 'volfrac': 'liq' — the summed L of
// the bars the line crossed (absorption: price kept meeting heavy volume on
// narrow bars there; favors older anchors, as 'vol') → 'liqfrac' — that as a
// share of the summed L of every bar since the anchor (needs
// MAXVOL_FRAC_MIN_SPAN bars after it, as 'volfrac'), so newer lines compete:
// the dynamic one. Unlike the volume pair, a wide breakout bar running
// through the line counts little. (A liquidity-weighted rejection step was
// tried and dropped — it overlapped too much with the wick pair.)
// Then the same six on the average aVWAPs ('avg_' modes): every candle's
// line is its average aVWAP instead (as the Alt+. fan's 'avg' mode), scored
// and drawn as such — same colors, labels prefixed "avg".
const FAN_RANK_MODES      = ['vol', 'volfrac', 'wick', 'wickfrac', 'liq', 'liqfrac',
                             'avg_vol', 'avg_volfrac', 'avg_wick', 'avg_wickfrac', 'avg_liq', 'avg_liqfrac'];
const FAN_LIQ_RANGE_FLOOR = 0.1;
// Crossed volume and its share in volume orange — volume density along the
// line, as the Volume Profile's; liquidity in the liquidity profile's sky
// blue.
const FAN_RANK_RGB        = { vol: VP_RGB_DEFAULT, volfrac: VP_RGB_DEFAULT, wick: '196,192,184', wickfrac: '140,140,140',
                              liq: '90,170,255', liqfrac: '90,170,255', sup: C_VALLEY_RGB, res: C_PEAK_RGB };
const FAN_RANK_TOP        = 5;
const FAN_RANK_SEP_MIN    = 3;      // top picks at least this many bars apart …
const FAN_RANK_SEP_FRAC   = 0.03;   // … or this share of the fan's span, whichever is more
const FAN_RANK_LEVELS     = 16;
const FAN_RANK_ALPHA_MIN  = 0.05;
const FAN_RANK_ALPHA_MID  = 0.4;
const FAN_RANK_GREY       = [150, 150, 150];
const FAN_RANK_WICK_ALPHA = 0.75;   // top-line opacity cap in the wick modes (off-white glares)
// Clicking a 'rank' fan (anywhere between its lowest and highest line, within
// FAN_HIT_PAD px) toggles its support / resistance view — sides applied to
// the step's own measure. Each line's side is from its wick direction: more
// lower-wick crossings (price dipped through and
// closed back above) → support (teal), more upper-wick crossings → resistance
// (red), equal → neither (grey context, never highlighted). Then the top
// FAN_RANK_TOP of each side by the step's score are drawn bold, the rest shade
// from faint grey toward their side's color by rank as usual. Stays on across
// the steps until clicked off.
const FAN_HIT_PAD         = 4;
// In the red/teal coloring, the fan's min/max aVWAPs — anchored at its
// highest peak and lowest valley — are highlighted in the same colors the
// aVWAP Min|Max lines use (avwap_max / avwap_min below), and wider.
const C_FAN_MAX      = 'rgba(255,0,0,1.0)';
const C_FAN_MIN      = 'rgba(0,255,255,0.85)';
const FAN_MINMAX_WIDTH = 2;
// A second '.' over a manual anchor adds stdev bands (vwap +/- k*stdev) —
// same rgb (amber), dashed, tiered opacity by k using the identical formula
// col_styles.py uses for aVWAP_pinch's own stdev bands (tightest band most
// visible, wider bands fade out).
const C_MANUAL_STDEV_RGB     = '255,193,7';
const MANUAL_STDEV_MAX_ALPHA = 0.65;
const MANUAL_STDEV_MIN_ALPHA = 0.45;
const MANUAL_STDEV_MULTIPLES = [1, 2]; // matches aVWAP_pinch's default stdev_multiples
// The aVWAP slope coloring (the Alt+. fan's 'slope' mode): slope scaled to
// the line's own AVWAP_SLOPE_PCTL percentile, so the full range gets used;
// grey when flat, shading to teal as it slopes up and red as it slopes down.
const AVWAP_SLOPE_PCTL   = 0.95;
const C_SLOPE_FLAT       = [150, 150, 150];
const C_SLOPE_UP         = [38, 166, 154];
const C_SLOPE_DOWN       = [239, 83, 80];
// Line styles of the '.' / Shift+. line (entry.lineStyle, stepped by clicking
// the line; kept through the rest of the cycle). Every bar's style uses only
// bars up to it, so replay never recolors the past:
//   slope    — change over LINE_SLOPE_WINDOW bars per bar, in ATR
//              (LINE_SLOPE_SCALE = full color): teal up, red down, grey flat
//   reaction — over LINE_REACT_WINDOW bars, bounces (the bar reaches the line
//              and closes on the side the last close was on) minus cuts (it
//              closes on the other side): white bounces, orange cuts, grey
//              even; fainter the fewer of them (LINE_REACT_FULL = full)
//   volume   — the market's pulse. Thickness: the broad volume level, an
//              average of the last bars (EMA, LINE_VOL_EMA) against the last
//              LINE_VOL_BASE bars' average (LINE_VOL_RATIO → LINE_VOL_WIDTH).
//              Brightness: how far the bar's own volume stands out from the
//              LINE_SPIKE_WINDOW bars before it, in σ of log volume
//              (LINE_SPIKE_Z → LINE_SPIKE_RGB, dim → volume orange → white-hot)
// Base colors of a '.' / Shift+. anchor or an Alt+. fan (baseColor, stepped by clicking
// its anchor candle): the candle, the plain line and its stdev bands. null is
// the default (amber / orange line, yellow candle). line / candle: opacities;
// the bands' own opacity is scaled by the line's.
const LINE_ALPHA          = 0.95;
const LINE_BASE = [
  null,
  { rgb: '150,150,150', line: LINE_ALPHA, candle: 1 },     // grey
  { rgb: '190,190,190', line: LINE_ALPHA, candle: 1 },     // mid grey
  { rgb: '230,230,230', line: LINE_ALPHA, candle: 1 },     // light grey (the plain grey is dim on a fan's faint lines)
  { rgb: '70,130,255',  line: LINE_ALPHA, candle: 1 },     // blue
  { rgb: '250,128,114', line: LINE_ALPHA, candle: 1 },     // salmon
  { rgb: '130,220,140', line: LINE_ALPHA, candle: 1 },     // pastel green
  { rgb: '150,150,150', line: 0.12,       candle: 0.25 },   // very faded grey
];
// The last color clicked to is kept (localStorage) and new '.' / Shift+.
// anchors and Alt+. fans start in it. On a fan it colors the candle and,
// in its amber coloring, the lines (the other colorings keep their own).
const LINE_BASE_KEY       = 'avwapBaseColor';
function savedBaseColor() {
  try {
    const k = Number(localStorage.getItem(LINE_BASE_KEY));
    return Number.isInteger(k) && k >= 0 && k < LINE_BASE.length ? k : 0;
  } catch { return 0; }
}
const ANCHOR_CLICK_PAD    = 4;      // px around the anchor candle's high–low that count as on it
const LINE_STYLES         = ['plain', 'slope', 'reaction', 'volume'];
const LINE_SLOPE_WINDOW   = 5;
const LINE_SLOPE_SCALE    = 0.1;
const LINE_REACT_WINDOW   = 30;
const LINE_REACT_FULL     = 3;
const LINE_VOL_EMA        = 10;
const LINE_VOL_BASE       = 100;
const LINE_VOL_RATIO      = [0.7, 1.5];   // about the 5th … 97th percentile on daily bars
const LINE_SPIKE_WINDOW   = 20;
const LINE_SPIKE_Z        = [0, 3];
const LINE_SPIKE_DIM      = 0.35;   // opacity of a bar that doesn't stand out
const LINE_SPIKE_RGB      = [255, 245, 220];
const LINE_VOL_WIDTH      = [1, 14];
const LINE_WIDTH          = 2;
const LINE_ALPHA_MIN      = 0.45;
const LINE_LEVELS         = 8;      // steps a score is rounded to, so equal neighbours draw as one stroke

// The Alt+. fan's 'slope' mode styles (see FAN_SLOPE_*): [up, down][level].
const FAN_SLOPE_STYLES = [C_SLOPE_UP, C_SLOPE_DOWN].map(to_ =>
  Array.from({ length: FAN_SLOPE_LEVELS + 1 }, (_, k) => {
    const t = k / FAN_SLOPE_LEVELS;
    const rgb = C_SLOPE_FLAT.map((f, q) => Math.round(f + (to_[q] - f) * t));
    return `rgba(${rgb.join(',')},${(FAN_SLOPE_ALPHA_MIN + (FAN_SLOPE_ALPHA_MAX - FAN_SLOPE_ALPHA_MIN) * t).toFixed(3)})`;
  }));

// ',' ',' (or '<') also pairs a Volume Profile with a manual anchor — fixed, sensible
// defaults rather than exposing the full configurable-indicator param set,
// since this tool is deliberately parameter-free (press a key, get a
// result). Reuses VolumeProfileSeries for rendering, so it looks identical
// to the real indicator's own 'bars' style; same POC/Value Area convention.
const MANUAL_VP_NUM_BINS       = 200;
const MANUAL_VP_FILL_OPACITY   = 0.4;
const MANUAL_VP_VALUE_AREA_PCT = 0.7;
// Clicking a '<' profile in its normal mode (see PROFILE_CLICK_LINE_PX)
// toggles its value area: the dashed VAH / VAL lines and the dimming of the
// bars outside them (MANUAL_VP_VALUE_AREA_PCT of the volume, grown out from
// the POC). The POC line itself is always drawn in this mode. Off by
// default; per profile. A Ctrl+, heatmap in normal mode gets the σ-space
// profile's value-area view instead (it's bands too): the bands outside the
// value area dropped, no VAH / VAL lines, the POC's band in SIGPROF_POC_RGB
// at SIGPROF_POC_ALPHA. A Ctrl+, heatmap in 'both' mode: the click drops
// its indigo side (levels below half the POC's volume), leaving only the
// orange levels, and draws the POC line (as '<' normal's); click again for
// both, no line. Per profile, kept apart from the
// value-area toggle.
const MANUAL_VP_HIT_WIDTH      = 0.3;   // volume_profile_series.js MAX_WIDTH_FRACTION
// Which profile a click picks — the σ-space volume profiles ('.' / Shift+.)
// and the '<' profiles in normal mode, all at once, so overlapping ones stay
// reachable: (1) a click within PROFILE_CLICK_LINE_PX of a profile's line —
// a σ profile's aVWAP (or average aVWAP), a '<' profile's POC line — picks
// that profile, the nearest line if several; (2) otherwise the profile that's
// brightest right under the cursor: a σ profile by the drawn opacity of its
// band there, a '<' profile at MANUAL_VP_FILL_OPACITY when the cursor is on
// one of its bars (within PROFILE_CLICK_PAD px of the bar's end), a Ctrl+,
// heatmap by its band's drawn opacity (anywhere across its span; in 'both'
// mode any drawn band, orange or — while shown — indigo); newest on
// a tie. Only each profile's value-area bands / bars count for (2) — its
// faint outer levels don't catch clicks.
const PROFILE_CLICK_LINE_PX    = 5;
const PROFILE_CLICK_PAD        = 4;
// Ctrl+, draws the same profile and modes as a heatmap — each level a band
// across the whole span, its value as opacity, up to MANUAL_HEAT_OPACITY
// (kept low so candles read through it).
const MANUAL_HEAT_OPACITY      = 0.5;
// A click on a '<' profile or Ctrl+, heatmap in normal mode toggles its
// value area; Shift+click its developing view (see ProfileDevPrimitive).
// Clicking a paired profile cycles its display mode (see VP_MODE_*). LVN
// mode: bars widest at the thinnest levels, POC moved to the deepest LVN,
// profile + lines recolored indigo; see volume_profile.py's
// heatmap_emphasis docs.
// Locality 0 = an exact mirror of the HVN widths (full width minus the
// normal bar), so bar length stays true to each level's real volume.
// Locality 1 (judge each bin against its own neighborhood) gave cleaner
// troughs but turned small local dips into full-width bars, burying the
// POC. Even so, the profile's thin top/bottom tails are usually its widest
// bars here — the LVN POC deliberately skips them (see _vpLvnPoc), so it
// marks the deepest real trough, not necessarily the widest bar. Node window (used by the LVN
// POC's trough detection) scales with the bin count: 16 of 200 bins is the
// same ~8%-per-side reach as the indicator's own 2-of-24 default.
const MANUAL_VP_LVN_LOCALITY = 0;
const MANUAL_VP_NODE_WINDOW  = 16;
// '<' (profile alone) and 'M' (its aVWAP set alone) cycle the same modes —
// '<' skips connected, which has no histogram. Order: normal → LVN → both histograms + both POCs (orange
// busiest level + indigo deepest LVN) → connected: no histogram at all, the
// aVWAP and other-side aVWAP carry the profile, joined at the right end by a
// connector coded like the histogram → wick map (see WICK_*) → rejection
// vs acceptance (see DIFF_*) → liquidity (see LIQ_*) → liquidity vs volume
// (see LDIV_*) → off; the last two '<' / Ctrl+, only.
const VP_MODE_NORMAL  = 0;
const VP_MODE_LVN     = 1;
const VP_MODE_BOTH    = 2;
const VP_MODE_CONNECT = 3;
const VP_MODE_WICK    = 4;
const VP_MODE_DIFF    = 5;
const VP_MODE_LIQ     = 6;
const VP_MODE_LDIV    = 7;
const VP_MODE_COUNT   = 8;
// Liquidity mode: volume per unit of price movement at each level — where
// a lot traded on narrow bars (absorption: effort without result) vs where
// price moved easily on little (a thin book). Each bar's liquidity is
// L = volume / (range in ATR(LIQ_ATR_PERIOD) at that bar) — an inverted
// Amihud illiquidity, ATR-scaled so calm and volatile stretches compare.
// A level's value is the mean L of the bars that traded through it,
// weighted by how much of each bar's range overlaps the level, shrunk
// toward the profile's overall mean by LIQ_PRIOR_VISITS bar-visits' worth
// so a level touched by one or two wicks doesn't spike on them. Ranges are
// floored at one level's height (dojis). Liquidity varies far less between
// levels than volume does (most sit within ~2× of each other), so bars are
// drawn above a baseline — the profile's LIQ_BASE_PCTL percentile level:
// LIQ_RGB, longest = full width, thin-book levels near zero — with its own
// POC (the most-liquid level) in the same color.
const LIQ_ATR_PERIOD   = 14;
const LIQ_BASE_PCTL    = 0.1;
const LIQ_PRIOR_VISITS = 3;
const LIQ_RGB          = '90,170,255';
const LIQ_ALPHA        = 0.45;
// Liquidity vs volume mode: where the two profiles disagree, by each
// level's percentile rank (0 … 1) in each. Yellow (the key-level color) —
// liquidity in its top
// half and outranking volume, by how much (rankL − max(rankV, ½)): brief
// but heavy stands, every visit meeting size, that the volume profile
// undersells. Faded grey (translucent orange on the dark chart just reads
// as brown) — volume in its top half and outranking
// liquidity (rankV − max(rankL, ½)): big only because price spent many bars
// there, an ordinary balance area: volume without defense. Volume orange —
// volume and defense: both in their top half and
// agreeing (min(rankL, rankV) − ½ − |rankL − rankV|): heavily traded and
// heavily defended, the levels a disagreement-only view would leave blank.
// Each level shows whichever of the three is largest (all 0 … ½, so
// lengths compare). The top-half gate matters: every bar's
// volume is spread evenly over its range, so liquidity ≈ ATR × volume ÷
// time at price (bars through the level), and a plain rank difference
// mostly re-draws an inverted time profile (every rarely-visited level outranking its small volume on
// middling liquidity). Scaled by
// how much of the level's liquidity is its own data rather than the
// LIQ_PRIOR_VISITS shrink (visits / (visits + prior)), since the shrink
// would rank thin tails mid-pack and fake a disagreement there. Its POC
// marks the strongest yellow level.
const LDIV_POS_RGB     = '255,220,50';
const LDIV_BOTH_RGB    = '255,152,0';
const LDIV_NEG_RGB     = '160,160,160';
const LDIV_DIM_ALPHA   = 0.3;
// Per-level classes (_liqVolBins), and their colors for the candle colorings.
const LDIV_NONE = 0, LDIV_LIQ = 1, LDIV_VOL = 2, LDIV_BOTH = 3;
export const LDIV_CLASS_RGB = [null, LDIV_POS_RGB, LDIV_NEG_RGB, LDIV_BOTH_RGB];
const LDIV_ALPHA       = 0.45;
// Wick map mode: a rejection map over the same levels as the profile. Each
// bar's upper wick (high down to its body top) and lower wick (low up to its
// body bottom) carry the bar's volume × that wick's share of its range,
// spread evenly over the wick's span; the body counts nothing. One off-white
// bar per level (WICK_RGB): length = all wick weight there, upper + lower.
// Translucent (WICK_FILL_ALPHA) so candles show through. The volume
// histogram itself isn't drawn in this mode. The aVWAPs are off-white too,
// thicker the more wick weight at the level they pass through; local wick
// peaks (≥ WICK_PEAK_MIN of the largest) pure white (C_WICK_PEAK).
const WICK_RGB        = '236,232,222';
const WICK_FILL_ALPHA = 0.3;
const WICK_PEAK_MIN   = 0.25;
const C_WICK_LINE     = `rgba(${WICK_RGB},0.8)`;
const C_WICK_PEAK     = 'rgba(255,255,255,1)';
// Rejection vs acceptance mode: the wick map's shape against the volume
// profile's. Each is scaled to its own total (shares of all wick weight /
// all volume), and a level's bar is the difference D = wick share − volume
// share. Since wick volume is part of a level's volume, that's exactly
// D = (level's share of all volume) × (its wick share − the profile's
// average wick share): positive where price is pushed away more than usual
// (relative rejection), negative where it holds more than usual (relative
// acceptance), weighted by how much traded there — thin levels stay near 0.
// D sums to 0 over the profile (before the rejection-area filter below); it's also exactly (total body volume / all
// volume) × (wick share − body share). Only the rejection side is drawn as
// bars: off-white for D > 0, longest = full width (DIFF_ALPHA); the
// acceptance side shows on the aVWAPs. The aVWAPs follow: off-white / orange by sign, thicker the
// larger |D|; each side's local peaks (≥ DIFF_PEAK_MIN of its largest)
// pure white / bright orange.
const DIFF_ALPHA    = 0.45;
const DIFF_PEAK_MIN = 0.25;
// Rejection area: only the relevant rejection levels are kept, value-area
// style. The rejection side (D > 0) is split into zones — contiguous levels,
// grouped across gaps of up to DIFF_ZONE_GAP of the levels (so a level split
// by a one-bin dip counts as one) — each scored by its area (its summed D:
// its total excess wick share). Zones are taken largest first until they
// hold DIFF_KEEP_SHARE of all the rejection; the rest — the minor cuts — are
// zeroed. Adaptive: one dominant zone keeps few, evenly spread rejection
// keeps more. The acceptance side (D < 0) is untouched.
// Then a length cut, drawn not computed: in the profile's bars / heatmap
// the surviving rejection levels at or under DIFF_MIN_LENGTH of the longest
// one fade to DIFF_FADED_ALPHA, so the long bars stand out (D itself, and
// the candle colorings / aVWAP coding that read it, keep them).
const DIFF_ZONE_GAP   = 0.01;
const DIFF_KEEP_SHARE = 0.7;
export const DIFF_MIN_LENGTH = 0.5;
const DIFF_FADED_ALPHA = 0.12;
// When a profile is paired ('<'), its aVWAP — and a second aVWAP
// anchored at the range's "other side" extremum (see _otherSideExtremum) —
// are drawn by ProfileLinePrimitive, coded like the profile's histogram;
// their chart series stay transparent.
// Bars after the anchor used to class it as a peak or valley (see
// _otherSideExtremum).
const OTHER_SIDE_WINDOW = 10;

// Opacity range for multi-config anchor types (currently peaks/valleys). All configs
// stay solid at the same width — line STYLE is reserved for signifying different data
// types elsewhere in the app (dashed = gaps, dotted = QQEMOD, etc.) — so within one
// type (all peaks, or all valleys) only opacity varies. The full range is spread
// evenly across however many configs of that type are actually present (computed per
// reveal in _buildAnchorPools), so contrast stays proportional to config count: with
// only 2 configs the gap is large and obvious; with more, steps shrink but stay evenly
// spaced across the same full range rather than bunching up or running out.
const CFG_OPACITY_MAX = 0.95;
const CFG_OPACITY_MIN = 0.22;

function _cfgTierColor(r, g, b, rank, total) {
  const alpha = total > 1
    ? CFG_OPACITY_MAX - (rank / (total - 1)) * (CFG_OPACITY_MAX - CFG_OPACITY_MIN)
    : CFG_OPACITY_MAX;
  return [`rgba(${r},${g},${b},${alpha.toFixed(2)})`, 2, 0];
}

// 'highlight_first' peaks/valleys styling: config 0 stays at full peak/valley hue
// and full line width; every other config is a thinner shade of grey instead of a
// shade of that hue, so the primary config reads clearly against a muted backdrop
// of the rest, instead of every config competing in the same color and weight.
//
// Opacity alone wasn't enough separation at solid width 2 — grey and the highlight
// color read as equally "bold" lines just in different hues. Contrast now comes from
// three stacked cues: grey uses the app's existing muted-gray rgb (same as gray_trans,
// used for All_avg) rather than a lighter ad-hoc one, its own opacity ceiling well
// below the highlight's (capped independently of CFG_OPACITY_MAX so a lone "other"
// config can't hit full opacity via _cfgTierColor's single-item branch), AND a
// narrower line width — so even a single other config is unambiguously secondary.
const GREY_TIER_RGB     = [100, 100, 100];
const GREY_OPACITY_MAX  = 0.4;
const GREY_OPACITY_MIN  = 0.15;

function _highlightFirstColor(r, g, b, rank, total) {
  if (rank === 0) return [`rgba(${r},${g},${b},${CFG_OPACITY_MAX})`, 2, 0];
  const greyRank  = rank - 1;
  const greyTotal = Math.max(total - 1, 1);
  const alpha = greyTotal > 1
    ? GREY_OPACITY_MAX - (greyRank / (greyTotal - 1)) * (GREY_OPACITY_MAX - GREY_OPACITY_MIN)
    : GREY_OPACITY_MAX;
  const [gr, gg, gb] = GREY_TIER_RGB;
  return [`rgba(${gr},${gg},${gb},${alpha.toFixed(2)})`, 1, 0];
}

// 'grayscale' peaks/valleys styling: every config (not just "the others") renders
// in the same muted grey family, tiered by opacity exactly like 'shades' would tier
// hue — so multiple configs stay distinguishable from each other, but none of them
// compete with price action for attention. Ignores the hue passed in (r,g,b) entirely,
// unlike 'highlight_first' which still uses it for the first config. Thin (width 1)
// like highlight_first's grey tier, but its own opacity ceiling — a bit higher than
// GREY_OPACITY_MAX/MIN since here grey is the only color in play, not a muted backdrop
// next to a full-color highlight.
const GRAYSCALE_OPACITY_MAX = 0.6;
const GRAYSCALE_OPACITY_MIN = 0.3;

function _grayscaleColor(r, g, b, rank, total) {
  const alpha = total > 1
    ? GRAYSCALE_OPACITY_MAX - (rank / (total - 1)) * (GRAYSCALE_OPACITY_MAX - GRAYSCALE_OPACITY_MIN)
    : GRAYSCALE_OPACITY_MAX;
  const [gr, gg, gb] = GREY_TIER_RGB;
  return [`rgba(${gr},${gg},${gb},${alpha.toFixed(2)})`, 1, 0];
}


// Draws one aVWAP fan (see FAN_* above) on a single canvas layer — a
// lightweight-charts series primitive on the fan's carrier line — instead of
// one chart series per anchor: hundreds of separate series made creating or
// rebuilding a fan take seconds. Values come straight from the engine's
// cumulative price·volume / volume arrays (no per-line storage); only bars in
// the visible range are drawn, and lines are batched by style (color, alpha,
// width) into a few Path2D strokes, faintest first so significant swings and
// the min/max lines sit on top.
class FanPrimitive {
  constructor(engine, fan) {
    this._engine = engine;
    this._fan = fan;
    const renderer = { draw: target => this._draw(target) };
    this._views = [{ renderer: () => renderer, zOrder: () => 'normal' }];
  }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._request = requestUpdate; }
  detached() { this._chart = this._series = this._request = null; }
  paneViews() { return this._views; }
  update() { this._request?.(); }

  /** 'rank' fan: whether chart-local (x, y) is between its lowest and highest
   * line at the nearest drawn bar (within half a bar), as last drawn. */
  hitTest(x, y) {
    const c = this._cols, P = FAN_HIT_PAD;
    if (!c) return false;
    let best = -1;
    for (let j = 0; j < c.xs.length; j++) {
      if (!(c.hi[j] >= c.lo[j])) continue;
      if (best < 0 || Math.abs(c.xs[j] - x) < Math.abs(c.xs[best] - x)) best = j;
    }
    return best >= 0 && Math.abs(c.xs[best] - x) <= Math.max(P, c.half)
      && y >= c.lo[best] - P && y <= c.hi[best] + P;
  }

  _draw(target) {
    const fan = this._fan, eng = this._engine;
    this._cols = null;
    if (!this._chart || !this._series || fan._toIdx == null) return;
    const ts = this._chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    if (!range) return;
    const toIdx = fan._toIdx, n = fan._n;
    const from = Math.max(0, Math.floor(range.from) - 1), to = Math.min(toIdx, Math.ceil(range.to) + 1);
    if (to < from) return;
    const xs = new Float64Array(to - from + 1);
    for (let i = from; i <= to; i++) xs[i - from] = ts.logicalToCoordinate(i) ?? NaN;
    const cumPV = eng._cumPV, cumVol = eng._cumVol, series = this._series;
    // 'rank' fan (and an Alt+. fan in 'flat'): per-bar y extent of its lines, for hitTest.
    const cols = fan.kind === 'rank' || fan.colorMode === 'flat'
      ? { xs, lo: new Float64Array(to - from + 1).fill(Infinity), hi: new Float64Array(to - from + 1).fill(-Infinity),
          half: xs.length > 1 ? Math.abs(xs[1] - xs[0]) / 2 : 4 }
      : null;
    const track = cols ? (i, y) => { const j = i - from; if (y < cols.lo[j]) cols.lo[j] = y; if (y > cols.hi[j]) cols.hi[j] = y; } : null;
    this._cols = cols;
    // Price → y. On a linear price scale that's a straight line, so derive it
    // once from two reference prices instead of calling priceToCoordinate for
    // every point (hundreds of thousands per frame for a full-chart fan).
    // Log / percentage scales fall back to the API.
    let toY = p => series.priceToCoordinate(p);
    if ((series.priceScale().options().mode ?? 0) === 0) {
      const y1 = series.priceToCoordinate(1), y2 = series.priceToCoordinate(2);
      if (y1 != null && y2 != null) { const k = y2 - y1, c = y1 - k; toY = p => c + k * p; }
    }
    // Style buckets: key -> {style, width, order, path}
    const buckets = new Map();
    // 'flat' mode: per-bar sum / count of every drawn line, for the average aVWAP.
    const avg = fan.colorMode === 'flat' && !fan.greyOnly ? { sum: new Float64Array(to - from + 1), cnt: new Uint32Array(to - from + 1) } : null;
    // 'slope' mode: a path per direction and level (see FAN_SLOPE_*).
    const slope = fan.colorMode === 'slope' || fan.colorMode === 'avg'
      ? { paths: FAN_SLOPE_STYLES.map(lvls => lvls.map(() => new Path2D())), atr: eng._getAtr(FAN_SLOPE_ATR) }
      : null;
    let firstAvg = null;
    const rankAvg = fan.kind === 'rank' && fan.colorMode.startsWith('avg_');
    if (rankAvg) {
      // Ranked average aVWAPs — each segment into its line's style bucket.
      this._avgLines({ from, to, toIdx, n, xs, toY, cumPV, cumVol }, (pv, v, i, k) => {
        const y = toY(v); if (y != null) track(i, y);
        const st = fan.styles[k];
        let b = buckets.get(st.key);
        if (!b) { b = { color: st.color, width: st.width, order: st.order, path: new Path2D() }; buckets.set(st.key, b); }
        return b.path;
      });
    } else if (fan.colorMode === 'avg') {
      // Average aVWAPs, each segment by its slope in ATR per bar (as 'slope').
      firstAvg = this._avgLines({ from, to, toIdx, n, xs, toY, cumPV, cumVol }, (pv, v, i) => {
        const atr = slope.atr[i], t = atr > 0 ? Math.min(1, Math.abs(v - pv) / atr / FAN_SLOPE_SCALE) : 0;
        return slope.paths[v >= pv ? 0 : 1][Math.round(t * FAN_SLOPE_LEVELS)];
      });
    } else fan.anchors.forEach((a, k) => {
      const st = fan.styles[k];
      if (!st || !st.visible || a > to || a > toIdx || fan.confirm[k] > n) return;
      let b = null;
      if (!slope) {
        b = buckets.get(st.key);
        if (!b) { b = { color: st.color, width: st.width, order: st.order, path: new Path2D() }; buckets.set(st.key, b); }
      }
      const pvBase = a > 0 ? cumPV[a - 1] : 0, volBase = a > 0 ? cumVol[a - 1] : 0;
      let pen = false, px = 0, py = 0, pv = 0;
      for (let i = Math.max(a, from); i <= to; i++) {
        const vol = cumVol[i] - volBase;
        if (!(vol > 0)) continue;
        const v = (cumPV[i] - pvBase) / vol;
        if (avg) { avg.sum[i - from] += v; avg.cnt[i - from]++; }
        const y = toY(v);
        const x = xs[i - from];
        if (y == null || Number.isNaN(x)) { pen = false; continue; }
        if (track) track(i, y);
        if (slope) {
          if (pen) {
            const atr = slope.atr[i], t = atr > 0 ? Math.min(1, Math.abs(v - pv) / atr / FAN_SLOPE_SCALE) : 0;
            const path = slope.paths[v >= pv ? 0 : 1][Math.round(t * FAN_SLOPE_LEVELS)];
            path.moveTo(px, py); path.lineTo(x, y);
          }
          px = x; py = y; pv = v; pen = true;
        } else if (pen) b.path.lineTo(x, y); else { b.path.moveTo(x, y); pen = true; }
      }
    });
    let avgPath = null;
    let firstPaths = null;
    if (firstAvg) {
      // The fan's first candle's average aVWAP, over the others — each
      // segment by whether its bar closed above or below the line.
      firstPaths = [new Path2D(), new Path2D()];   // above, below
      let px = NaN, py = NaN;
      for (let i = from; i <= to; i++) {
        const v = firstAvg[i - from], x = xs[i - from];
        const y = Number.isNaN(v) || Number.isNaN(x) ? null : toY(v);
        if (y == null) { px = NaN; continue; }
        if (!Number.isNaN(px)) {
          const path = firstPaths[eng._closes[i] >= v ? 0 : 1];
          path.moveTo(px, py); path.lineTo(x, y);
        }
        px = x; py = y;
      }
    } else if (avg) {
      avgPath = new Path2D();
      let pen = false;
      for (let i = from; i <= to; i++) {
        const c = avg.cnt[i - from], x = xs[i - from];
        const y = c ? toY(avg.sum[i - from] / c) : null;
        if (y == null || Number.isNaN(x)) { pen = false; continue; }
        if (pen) avgPath.lineTo(x, y); else { avgPath.moveTo(x, y); pen = true; }
      }
    }
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      ctx.lineJoin = 'round';
      for (const b of [...buckets.values()].sort((p, q) => p.order - q.order)) {
        ctx.strokeStyle = b.color;
        ctx.lineWidth = b.width;
        ctx.stroke(b.path);
      }
      if (slope) {
        ctx.lineWidth = 1;
        // Faintest first, so steep segments draw over flat ones.
        for (let k = 0; k <= FAN_SLOPE_LEVELS; k++) for (let d = 0; d < 2; d++) {
          ctx.strokeStyle = FAN_SLOPE_STYLES[d][k]; ctx.stroke(slope.paths[d][k]);
        }
      }
      if (avgPath) {
        ctx.strokeStyle = C_FAN_AVG;
        ctx.lineWidth = FAN_AVG_WIDTH;
        ctx.stroke(avgPath);
      }
      if (firstPaths) {
        ctx.lineWidth = FAN_FIRST_WIDTH;
        ctx.lineCap = 'round';
        ctx.strokeStyle = C_FAN_FIRST_ABOVE; ctx.stroke(firstPaths[0]);
        ctx.strokeStyle = C_FAN_FIRST_BELOW; ctx.stroke(firstPaths[1]);
      }
      ctx.restore();
    });
  }

  /** 'avg' mode: every fan anchor c's average aVWAP — at bar i, the mean of
   * the aVWAPs anchored at every candle c … i (all candles, not only the
   * fan's drawn anchors). Per bar, one backward pass over the span gives
   * every candle's sum at once (S_c = S_{c+1} + aVWAP(c, i)), so the cost
   * matches drawing the fan's own lines. Each segment goes to pathOf(prevValue, value, i, lineIndex).
   * Returns the first candle's (fan.lo) average aVWAP over [from, to]. */
  _avgLines({ from, to, toIdx, n, xs, toY, cumPV, cumVol }, pathOf) {
    const fan = this._fan, lo = fan.lo;
    const ks = [];
    fan.anchors.forEach((a, k) => { if (a <= to && a <= toIdx && fan.confirm[k] <= n) ks.push(k); });
    const first = new Float64Array(to - from + 1).fill(NaN);
    if (!ks.length) return first;
    // Drawn anchors by bar, for the backward pass.
    const kAt = new Int32Array(to - lo + 1).fill(-1);
    for (const k of ks) kAt[fan.anchors[k] - lo] = k;
    const K = fan.anchors.length;
    const px = new Float64Array(K).fill(NaN), py = new Float64Array(K).fill(NaN), pv = new Float64Array(K);
    for (let i = Math.max(lo, from); i <= to; i++) {
      const x = xs[i - from];
      let sum = 0, cnt = 0;
      for (let c = i; c >= lo; c--) {
        const vol = cumVol[i] - (c > 0 ? cumVol[c - 1] : 0);
        if (vol > 0) { sum += (cumPV[i] - (c > 0 ? cumPV[c - 1] : 0)) / vol; cnt++; }
        const k = kAt[c - lo];
        if (k < 0) continue;
        const y = cnt && !Number.isNaN(x) ? toY(sum / cnt) : null;
        if (y == null) { px[k] = NaN; continue; }
        const v = sum / cnt;
        if (!Number.isNaN(px[k])) { const path = pathOf(pv[k], v, i, k); path.moveTo(px[k], py[k]); path.lineTo(x, y); }
        px[k] = x; py[k] = y; pv[k] = v;
      }
      if (cnt) first[i - from] = sum / cnt;
    }
    return first;
  }
}

// Price → y for a series: on a linear price scale a straight line through two
// reference prices (far cheaper than priceToCoordinate per point), otherwise
// the API.
function priceToYFn(series) {
  let toY = p => series.priceToCoordinate(p);
  if ((series.priceScale().options().mode ?? 0) === 0) {
    const y1 = series.priceToCoordinate(1), y2 = series.priceToCoordinate(2);
    if (y1 != null && y2 != null) { const k = y2 - y1, c = y1 - k; toY = p => c + k * p; }
  }
  return toY;
}

// The filled fan shape of a '.' / Shift+. anchor colored by σ zone (see FAN_SIGMA_ZONE_*), up to
// entry._toIdx — the aVWAPs' (_fanLo / _fanHi) or, for an average aVWAP,
// the average aVWAPs' (_avgFanLo / _avgFanHi); under the candles.
class FanShapePrimitive {
  constructor(entry) {
    this._entry = entry;
    const renderer = { draw: target => this._draw(target) };
    this._views = [{ renderer: () => renderer, zOrder: () => 'bottom' }];
  }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._request = requestUpdate; }
  detached() { this._chart = this._series = this._request = null; }
  paneViews() { return this._views; }
  update() { this._request?.(); }

  _draw(target) {
    const e = this._entry, lo = e.avgOnly ? e._avgFanLo : e._fanLo, hi = e.avgOnly ? e._avgFanHi : e._fanHi;
    if (!this._chart || !this._series || !lo || e._toIdx == null) return;
    const ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    const from = Math.max(e.anchorIdx, Math.floor(range.from) - 1), to = Math.min(e._toIdx, Math.ceil(range.to) + 1);
    if (to <= from) return;
    const toY = priceToYFn(this._series);
    const pts = [];
    for (let i = from; i <= to; i++) {
      const x = ts.logicalToCoordinate(i);
      if (x == null || Number.isNaN(lo[i])) continue;
      pts.push([x, toY(hi[i]), toY(lo[i])]);
    }
    if (pts.length < 2) return;
    // The closed polygon between two per-bar edges (arrays of [x, y]).
    const between = (upper, lower, path = new Path2D()) => {
      upper.forEach(([x, y], k) => (k ? path.lineTo(x, y) : path.moveTo(x, y)));
      for (let k = lower.length - 1; k >= 0; k--) path.lineTo(lower[k][0], lower[k][1]);
      path.closePath();
      return path;
    };
    const area = between(pts.map(([x, yh]) => [x, yh]), pts.map(([x, , yl]) => [x, yl]));
    // The σ zones around the line (FAN_SIGMA_ZONE_*), each clipped to the fan's area.
    const sg = e._sigma;
    let zones = null;
    if (sg) {
      const at = k => { const out = []; for (let i = from; i <= to; i++) {
        const x = ts.logicalToCoordinate(i), m = sg.mean(i), d = sg.sd(i);
        if (x != null && !Number.isNaN(m) && !Number.isNaN(d)) out.push([x, toY(m + k * d)]);
      } return out; };
      const p2 = at(2), p1 = at(1), m0 = at(0), n1 = at(-1), n2 = at(-2);
      if (m0.length >= 2) {
        const far = y => m0.map(([x]) => [x, y]);               // past any fan edge
        const top = far(-1e5), bottom = far(1e5);
        // [side][zone] — side 0 above the line, 1 below; zone 0 within 1σ, 1 at 1–2σ, 2 beyond.
        zones = [[between(p1, m0), between(p2, p1), between(top, p2)],
                 [between(m0, n1), between(n1, n2), between(n2, bottom)]];
      }
    }
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      if (!zones) return;
      ctx.save();
      ctx.clip(area);
      zones.forEach((side, sd) => side.forEach((z, q) => {
        ctx.fillStyle = `rgba(${FAN_SIGMA_ZONE_RGB[sd][q]},${FAN_SIGMA_ZONE_ALPHA})`;
        ctx.fill(z);
      }));
      ctx.restore();
    });
  }
}

const SIGWICK_UPPER_RGB = [239, 83, 80];
const SIGWICK_LOWER_RGB = [38, 166, 154];
const SIGWICK_FULL      = 0.35;
/** The σ-space wick map's color for an upper-wick share u (see SIGWICK_*). */
function sigWickRgb(u) {
  const mid = WICK_RGB.split(',').map(Number);
  const t = Math.min(1, Math.abs(u - 0.5) / SIGWICK_FULL), to = u >= 0.5 ? SIGWICK_UPPER_RGB : SIGWICK_LOWER_RGB;
  return mid.map((c, q) => Math.round(c + (to[q] - c) * t)).join(',');
}

// Wick map, imbalance view (sigWickView 2): the net wick imbalance at each
// σ distance, on one scale for both sides. Per bin N = upper − lower wick
// weight (each wick weighted by its bar's volume × its share of the range, so
// heavy-volume rejection counts for more): N > 0 resistance, pure
// SIGWICK_UPPER_RGB; N < 0 support, pure SIGWICK_LOWER_RGB (no off-white
// blend). Opacity = IMB_ALPHA_MAX × (|N| ÷ the largest |N| of either side)
// ^ IMB_GAMMA — one shared scale, so a side with less imbalance is drawn
// fainter and the support / resistance balance stays readable; the gamma
// pushes the small imbalances down so the strongest stand out. Bins under
// IMB_MIN of the largest are dropped. No yellow POC band here — it would
// hide which side the level is.
const IMB_MIN       = 0.05;
const IMB_ALPHA_MAX = 0.8;
const IMB_GAMMA     = 1.5;
/** The imbalance view per bin (see IMB_*) from upper-wick and all-wick
 * weight: { alpha (drawn opacity, 0 = not drawn), sign (+1 resistance,
 * −1 support) }. */
function sigWickImbalance(upW, wickW) {
  const n = upW.length, N = Array.from(upW, (u, k) => 2 * u - wickW[k]);
  const alpha = new Float64Array(n), sign = new Int8Array(n);
  let maxAbs = 0;
  for (const x of N) if (Math.abs(x) > maxAbs) maxAbs = Math.abs(x);
  if (!(maxAbs > 0)) return { alpha, sign };
  for (let k = 0; k < n; k++) {
    const t = Math.abs(N[k]) / maxAbs;
    if (t < IMB_MIN) continue;
    alpha[k] = IMB_ALPHA_MAX * Math.pow(t, IMB_GAMMA);
    sign[k] = Math.sign(N[k]);
  }
  return { alpha, sign };
}

// The POC band's color follows each step's own scheme (sigmaPocStyle): the
// volume step keeps the classic yellow (SIGPROF_POC_RGB, SIGPROF_POC_ALPHA);
// the others draw their POC bin in its own band's hue, made pure and solid
// (SIGPROF_POC_OWN_ALPHA) — liquidity vs volume in its class color (usually
// the liquidity-only yellow, as the '<' profile's POC), the monochrome wick
// map and rejection vs acceptance pure white (as the '<' wick / rejection
// peaks), the split wick map its side's full red / teal.
const SIGPROF_POC_OWN_ALPHA = 0.8;
// The high / low pair step of the '<', Ctrl+, and σ-space profiles (see _showPair).
const PAIR_RGB = { hi: '239,83,80', lo: '38,166,154' };
const PAIR_DIM = 0.4;   // a pair's lesser kind of level (the LVN side of 'both', ...), as a share of the opacity
const C_SIGPROF_POC_WHITE   = '255,255,255';
/** { rgb, alpha } of a σ-space step's POC band at bin k (see SIGPROF_POC_OWN_ALPHA). */
function sigmaPocStyle(mode, sp, k, view) {
  if (mode === 'vol') return { rgb: SIGPROF_POC_RGB, alpha: SIGPROF_POC_ALPHA };
  if (mode === 'liq' && sp.lv) return { rgb: LDIV_CLASS_RGB[sp.lv.cls[k]] ?? LDIV_POS_RGB, alpha: SIGPROF_POC_OWN_ALPHA };
  if ((mode === 'wick' || mode === 'diff') && view === 1) {
    const rgb = (sp.upShare[k] >= 0.5 ? SIGWICK_UPPER_RGB : SIGWICK_LOWER_RGB).join(',');
    return { rgb, alpha: SIGPROF_POC_OWN_ALPHA };
  }
  return { rgb: C_SIGPROF_POC_WHITE, alpha: SIGPROF_POC_OWN_ALPHA };
}

/** The POC bin of a σ-space profile step (see SIGPROF_POC_ALPHA), or -1:
 * the busiest bin for 'vol'; the liquidity vs volume POC (the strongest
 * liquidity-only bin, as the '<' profile's) for 'liq', else its largest |D|;
 * the heaviest wick bin for 'wick'; the strongest rejection bin for 'diff'. */
function sigmaPocBin(mode, sp, view = 0) {
  if (mode === 'vol') return sp.va ? sp.va.poc : -1;
  if (mode === 'liq' && sp.lv?.pocK >= 0) return sp.lv.pocK;
  const v = mode === 'liq' ? sp.lv?.D.map(Math.abs) : mode === 'wick' ? sp.wick
    : mode === 'diff' ? (view === 3 ? sp.Dloc : view === 2 ? sp.Dall : sp.D) : null;
  if (!v) return -1;
  let best = -1;
  for (let k = 0; k < v.length; k++) if (v[k] > 0 && (best < 0 || v[k] > v[best])) best = k;
  return best;
}

// Developing view (Shift+click on any aVWAP VP — a σ-space step, a '<'
// profile or a Ctrl+, heatmap — toggles it, per profile; plain clicks still
// cycle its click views): instead of one profile across the whole span,
// each bar's column shows the profile as it stood at that bar — the same
// step / mode, computed from the anchor up to that bar, in the colors of
// the click view or mode it's in, scaled to that bar's own strongest level.
// A level stays empty until its volume (or wicks, rejection, liquidity…)
// first appears, so each band starts where that began, and the column's POC
// (each step's / mode's own, in its own color) traces how it moved as the
// profile built. Price-space profiles keep the final profile's price levels
// and are drawn as heatmap columns (a '<' profile's bars can't show time).
// Rows are cached per profile (entry._sigRows / entry._vpRows): a bar's
// profile only depends on the bars up to it, so replay steps reuse them.

// Rejection vs acceptance is the exception (DIFF_DEV_*): per-bar columns
// there flickered — each bar's rejection-area cut, fade and own scale
// switch levels on and off as the profile builds. Instead each level the
// whole span's profile draws (its final cut and colors) is one band from
// the bar it became that level — where its current run of rejection
// (D > 0; or acceptance, D < 0, in the views that draw it) began, usually
// the candle whose wick put it there — to the current bar. Along the band
// its opacity follows the level's own wick volume so far, on one scale: its
// final opacity × (wick volume at the level up to that bar ÷ at the current
// bar), floored at DIFF_DEV_MIN_SHARE so the start shows — it steps up each
// time another wick lands there and never dims (acceptance levels by their
// body volume instead). DiffRuns tracks the runs and the volume bar by bar,
// cumulatively (O(levels) per bar).
const DIFF_DEV_MIN_SHARE = 0.15;
class DiffRuns {
  constructor(n, t0) {
    this.sign = new Int8Array(n); this.start = new Int32Array(n).fill(t0);
    this.t0 = t0; this.wick = []; this.body = [];
  }
  /** Bar i's D per level: a level whose sign changed starts a run at i. */
  step(D, i) {
    for (let k = 0; k < this.sign.length; k++) {
      const s = Math.sign(D[k]);
      if (s !== this.sign[k]) { this.sign[k] = s; this.start[k] = i; }
    }
  }
  /** Record the cumulative wick / body volume per level as of bar i (every bar from t0 on). */
  keep(i, wick, body) { this.wick[i - this.t0] = Float32Array.from(wick); this.body[i - this.t0] = Float32Array.from(body); }
  /** Opacity share of level k at bar i, against bar end (see DIFF_DEV_MIN_SHARE); acc: by body volume. */
  share(k, i, end, acc = false) {
    const a = acc ? this.body : this.wick, last = a[end - this.t0]?.[k];
    const cur = a[Math.max(0, i - this.t0)]?.[k] ?? 0;
    return last > 0 ? Math.max(DIFF_DEV_MIN_SHARE, Math.min(1, cur / last)) : 1;
  }
}

/** Whether σ bin k of a rejection vs acceptance step is drawn as acceptance
 * (D < 0, in the views that draw it) — its developing band then steps with
 * body volume instead of wick volume (see DIFF_DEV_MIN_SHARE). */
function sigDiffAcc(e, sp, k) {
  const vw = e.sigView ?? 0, ra = vw === 3 ? sp.Dloc : vw === 2 ? sp.Dall : null;
  return !!ra && ra[k] < 0;
}

/** Spread weight w over σ range [a, b] into σ bins arr (SIGPROF_STEP wide
 * from −SIGPROF_Z), by overlap. */
function addSigmaZ(arr, a, b, w) {
  if (!(b > a) || !(w > 0)) return;
  const nb = arr.length, zMin = -SIGPROF_Z;
  const k0 = Math.max(0, Math.floor((a - zMin) / SIGPROF_STEP)), k1 = Math.min(nb - 1, Math.floor((b - zMin) / SIGPROF_STEP));
  for (let k = k0; k <= k1; k++) {
    const lo = zMin + k * SIGPROF_STEP, ov = Math.min(lo + SIGPROF_STEP, b) - Math.max(lo, a);
    if (ov > 0) arr[k] += w * ov / (b - a);
  }
}

/** How a σ-space step's bins are drawn for profile sp in entry e's click
 * view (see sigView): cell(k) → [rgb, alpha] or null (not drawn). */
function sigmaStyle(e, sp) {
  const lv = sp.lv, wk = sp.wick, rd = sp.D, vw = e.sigView ?? 0;
  const imb = wk && vw === 2 ? sp.imb : null, ra = rd && vw >= 2 ? (vw === 3 ? sp.Dloc : sp.Dall) : null;
  const raMax = vw === 3 ? sp.maxAbsLoc : sp.maxAbs;
  const valOf = k => (imb ? imb.alpha[k] : ra ? (raMax > 0 ? Math.abs(ra[k]) / raMax : 0)
    : (lv ? Math.abs(lv.D[k]) : wk ? wk[k] : rd ? Math.max(0, rd[k]) : sp.bins[k]) / sp.max);
  const rgbOf = k => (lv ? LDIV_CLASS_RGB[lv.cls[k]]
    : imb ? (imb.sign[k] > 0 ? SIGWICK_UPPER_RGB : SIGWICK_LOWER_RGB).join(',')
    : ra ? (ra[k] > 0 ? WICK_RGB : VP_RGB_DEFAULT)
    : (wk || rd) && vw === 1 ? sigWickRgb(sp.upShare[k])
    : wk || rd ? WICK_RGB : VP_RGB_DEFAULT);
  const dimOf = k => (lv && lv.cls[k] === LDIV_VOL ? LDIV_DIM_ALPHA / LDIV_ALPHA : 1);
  const alphaOf = k => (imb ? imb.alpha[k] : ra ? valOf(k) * SIGPROF_HEAT_ALPHA
    : rd && rd[k] <= DIFF_MIN_LENGTH * sp.max ? DIFF_FADED_ALPHA
    : valOf(k) * SIGPROF_HEAT_ALPHA * dimOf(k));
  // Value-area view (see SIGPROF_POC_RGB): volume step, clicked.
  const va = e.sigMode === 'vol' && vw === 1 ? sp.va : null;
  const pocOnly = e.sigMode === 'vol' && vw === 2;   // volume step, clicked twice
  // The step's POC bin, always highlighted (see SIGPROF_POC_ALPHA) —
  // except in the wick map's imbalance view (see IMB_*).
  const poc = imb ? -1 : sigmaPocBin(e.sigMode, sp, vw);
  const pocSt = poc >= 0 ? sigmaPocStyle(e.sigMode, sp, poc, vw) : null;
  const cell = k => {
    if (!(valOf(k) > 0) || (pocOnly && k !== poc) || (va && (k < va.lo || k > va.hi))) return null;
    // A pair's half (see _showPair): its own red / teal, the POC band solid.
    if (e.pairRgb) return k === poc ? [e.pairRgb, SIGPROF_POC_OWN_ALPHA] : [e.pairRgb, alphaOf(k)];
    if (k === poc) return [pocSt.rgb, pocSt.alpha];
    const rgb = rgbOf(k);
    return rgb ? [rgb, alphaOf(k)] : null;
  };
  return { cell };
}

// The σ-space volume profile of a '.' / Shift+. anchor (see SIGPROF_*):
// entry._sigProf = { bins, zMin, step, max } and entry._sigma (the line's
// per-bar mean / σ), up to entry._toIdx; under the candles. With
// entry.sigDev, the developing view (see above) from engine._sigmaRow.
class SigmaProfilePrimitive {
  constructor(entry, engine) {
    this._entry = entry;
    this._engine = engine;
    const renderer = { draw: target => this._draw(target) };
    this._views = [{ renderer: () => renderer, zOrder: () => 'bottom' }];
  }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._request = requestUpdate; }
  detached() { this._chart = this._series = this._request = null; }
  paneViews() { return this._views; }
  update() { this._request?.(); }

  /** The profile drawn at bar i: the developing row, or the whole span's. */
  _profileAt(i) {
    const e = this._entry;
    return e.sigDev ? this._engine._sigmaRow(e, i) : e._sigProf;
  }

  /** What a click at chart-local (x, y) hits, as last drawn (see
   * PROFILE_CLICK_LINE_PX): { lineDist (px from the line, at the nearest bar),
   * strength (the band's drawn opacity there, 0 where none is drawn) },
   * or null off the profile's bars. */
  probe(x, y) {
    const cols = this._cols;
    if (!cols?.length || !this._series) return null;
    let best = null;
    for (const c of cols) if (!best || Math.abs(c[0] - x) < Math.abs(best[0] - x)) best = c;
    if (Math.abs(best[0] - x) > Math.max(PROFILE_CLICK_PAD, this._halfBar ?? 0)) return null;
    const [, m, d, i] = best, toY = priceToYFn(this._series);
    const lineDist = Math.abs(y - toY(m));
    const e = this._entry, diffDev = e.sigDev && e.sigMode === 'diff';
    const price = this._series.coordinateToPrice(y), sp = diffDev ? e._sigProf : this._profileAt(i);
    let strength = 0;
    if (price != null && sp && sp.max > 0) {
      const k = Math.floor(((price - m) / d - sp.zMin) / sp.step);
      const run = diffDev ? this._engine._sigmaDiffStarts(e, e._toIdx) : null;
      const live = !run || i >= run.start[k];
      const c = live && k >= 0 && k < sp.bins.length ? sigmaStyle(e, sp).cell(k) : null;
      strength = c ? c[1] * (run ? run.share(k, i, e._toIdx, sigDiffAcc(e, sp, k)) : 1) : 0;
    }
    return { lineDist, strength };
  }

  _draw(target) {
    this._cols = null;
    const e = this._entry, sp = e._sigProf, sg = e._sigma;
    if (!this._chart || !this._series || !sp || !sg || !(sp.max > 0) || e._toIdx == null) return;
    const ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    const from = Math.max(e.anchorIdx, Math.floor(range.from) - 1), to = Math.min(e._toIdx, Math.ceil(range.to) + 1);
    const toY = priceToYFn(this._series);
    // Per visible bar: x, line, σ, bar index.
    const cols = [];
    for (let i = from; i <= to; i++) {
      const x = ts.logicalToCoordinate(i), m = sg.mean(i), d = sg.sd(i);
      if (x != null && !Number.isNaN(m) && d > 0) cols.push([x, m, d, i]);
    }
    this._halfBar = ts.options().barSpacing / 2;
    this._cols = cols;
    if (cols.length < 2) return;
    const nb = sp.bins.length;
    const band = (ctx, k, c, cs) => {
      if (cs.length < 2) return;
      const z0 = sp.zMin + k * sp.step, z1 = z0 + sp.step;
      const path = new Path2D();
      cs.forEach(([x, m, d], j) => (j ? path.lineTo(x, toY(m + z1 * d)) : path.moveTo(x, toY(m + z1 * d))));
      for (let j = cs.length - 1; j >= 0; j--) { const [x, m, d] = cs[j]; path.lineTo(x, toY(m + z0 * d)); }
      path.closePath();
      ctx.fillStyle = `rgba(${c[0]},${c[1].toFixed(3)})`;
      ctx.fill(path);
    };
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      if (e.sigDev && e.sigMode === 'diff') {
        // Rejection vs acceptance (see DiffRuns): each final level from its start.
        // Split where the opacity steps (a new wick there), one band per stretch.
        const st = sigmaStyle(e, sp), run = this._engine._sigmaDiffStarts(e, e._toIdx);
        for (let k = 0; k < nb; k++) {
          const c = st.cell(k);
          if (!c) continue;
          const acc = sigDiffAcc(e, sp, k), cs = cols.filter(col => col[3] >= run.start[k]);
          let j0 = 0;
          for (let j = 1; j <= cs.length; j++) {
            const f0 = run.share(k, cs[j0][3], e._toIdx, acc);
            if (j < cs.length && run.share(k, cs[j][3], e._toIdx, acc) === f0) continue;
            band(ctx, k, [c[0], c[1] * f0], cs.slice(j0 ? j0 - 1 : 0, j));
            j0 = j;
          }
        }
        return;
      }
      if (e.sigDev) {
        // Developing: per pair of bars, one quad per bin, in the later bar's row.
        for (let j = 1; j < cols.length; j++) {
          const [xa, ma, da] = cols[j - 1], [xb, mb, db, i] = cols[j];
          const row = this._engine._sigmaRow(e, i);
          if (!row || !(row.max > 0)) continue;
          const st = sigmaStyle(e, row);
          for (let k = 0; k < nb; k++) {
            const c = st.cell(k);
            if (!c) continue;
            const z0 = sp.zMin + k * sp.step, z1 = z0 + sp.step;
            ctx.beginPath();
            ctx.moveTo(xa, toY(ma + z1 * da)); ctx.lineTo(xb, toY(mb + z1 * db));
            ctx.lineTo(xb, toY(mb + z0 * db)); ctx.lineTo(xa, toY(ma + z0 * da));
            ctx.closePath();
            ctx.fillStyle = `rgba(${c[0]},${c[1].toFixed(3)})`;
            ctx.fill();
          }
        }
        return;
      }
      // Heatmap cloud: one band per bin, following the line.
      const st = sigmaStyle(e, sp);
      for (let k = 0; k < nb; k++) {
        const c = st.cell(k);
        if (c) band(ctx, k, c, cols);
      }
    });
  }
}

// A '<' profile's or Ctrl+, heatmap's developing view (see above):
// entry._vpDev = { lo, bs, nb } (the final profile's price levels), each bar's
// column from engine._vpRow — heatmap cells ({ i, rgb, a }) — up to
// entry._toIdx; under the candles.
class ProfileDevPrimitive {
  constructor(entry, engine) {
    this._entry = entry;
    this._engine = engine;
    const renderer = { draw: target => this._draw(target) };
    this._views = [{ renderer: () => renderer, zOrder: () => 'bottom' }];
  }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._request = requestUpdate; }
  detached() { this._chart = this._series = this._request = null; }
  paneViews() { return this._views; }
  update() { this._request?.(); }

  _draw(target) {
    const e = this._entry, hd = e._vpDev;
    if (!this._chart || !this._series || !hd || e._toIdx == null) return;
    const ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    const from = Math.max(e.anchorIdx, Math.floor(range.from) - 1), to = Math.min(e._toIdx, Math.ceil(range.to) + 1);
    const half = ts.options().barSpacing / 2, toY = priceToYFn(this._series);
    const ys = Array.from({ length: hd.nb + 1 }, (_, k) => toY(hd.lo + k * hd.bs));
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      if (e.vpMode === VP_MODE_DIFF) {
        // Rejection vs acceptance (see DiffRuns): the final column's levels,
        // each one band from its start bar to the current one.
        // Opacity steps with the level's wick volume so far (see DIFF_DEV_MIN_SHARE):
        // one rect per stretch of equal opacity.
        const cells = this._engine._vpRow(e, e._toIdx), run = this._engine._vpDiffStarts(e, e._toIdx);
        if (!cells) return;
        for (const { i: k, rgb, a } of cells) {
          if (!(a > 0) || k < 0 || k >= hd.nb) continue;
          const y0 = Math.min(ys[k], ys[k + 1]), y1 = Math.max(ys[k], ys[k + 1]);
          let i0 = Math.max(run.start[k], from);
          while (i0 <= to) {
            const f = run.share(k, i0, e._toIdx);
            let i1 = i0;
            while (i1 + 1 <= to && run.share(k, i1 + 1, e._toIdx) === f) i1++;
            const xa = ts.logicalToCoordinate(i0), xb = ts.logicalToCoordinate(i1);
            if (xa != null && xb != null) {
              ctx.fillStyle = `rgba(${rgb},${(a * f).toFixed(3)})`;
              ctx.fillRect(xa - half, y0, xb - xa + 2 * half, Math.max(1, y1 - y0));
            }
            i0 = i1 + 1;
          }
        }
        return;
      }
      for (let i = from; i <= to; i++) {
        const x = ts.logicalToCoordinate(i);
        const cells = x == null ? null : this._engine._vpRow(e, i);
        if (!cells) continue;
        for (const { i: k, rgb, a } of cells) {
          if (!(a > 0) || k < 0 || k >= hd.nb) continue;
          const y0 = Math.min(ys[k], ys[k + 1]), y1 = Math.max(ys[k], ys[k + 1]);
          ctx.fillStyle = `rgba(${rgb},${a.toFixed(3)})`;
          ctx.fillRect(x - half, y0, 2 * half, Math.max(1, y1 - y0));
        }
      }
    });
  }
}

// The '<' profile anchor's own aVWAP — and its other-side aVWAP — drawn
// by ProfileLinePrimitive in every profile mode (their chart series stay
// transparent) as a filled ribbon: at each point its thickness is the
// histogram bar at that price, the mode's bar length scaled so the longest
// bar is PROFILE_RIBBON_MAX px (never under PROFILE_RIBBON_MIN, so the line
// stays continuous). The ribbon steps wherever the line crosses a level
// boundary, so the histogram's shape is stamped onto the line:
//   normal (VP_MODE_NORMAL) — volume orange, thickness by the level's volume
//     share of the POC;
//   LVN (VP_MODE_LVN) — indigo, by 1 − share (thick through thin levels);
//   Both (VP_MODE_BOTH) / connected (VP_MODE_CONNECT) —
//     orange above half the
//     POC's volume, indigo below (the mixed histogram's split), thickness by
//     node strength: the level's distance from that midpoint;
//   wick map (VP_MODE_WICK) — off-white, thickness by the level's wick
//     weight, wick peaks pure white (see WICK_*);
//   rejection vs acceptance (VP_MODE_DIFF) — off-white where the level is
//     relatively rejection-heavy, orange where acceptance-heavy, thickness
//     by the difference's size (see DIFF_*).
// Stretches through one of the mode's peak levels (profilePeakColors) take
// that peak's color instead — the POC yellow, HVN peaks bright orange, LVN
// troughs electric violet. The histogram itself stays plain.
const PROFILE_RIBBON_MAX     = 16;
const PROFILE_RIBBON_MIN     = 1;
const PROFILE_RIBBON_ALPHA   = 0.8;
// Connected mode: each aVWAP starts at its anchor candle's wick
// tip — the low for a valley anchor, the high for a peak (the other-side
// aVWAP's anchor is the range's extreme, so its tip is that extreme) —
// instead of mid-candle, so the shape reaches the range's full extent; at
// the end bar a vertical ribbon joins the two aVWAPs' ends. Both are coded
// like the lines (a centered histogram of the levels they pass through).
const C_PROFILE_LINE_POC     = 'rgba(255,214,0,1)';
const C_PROFILE_PEAK_HVN     = 'rgba(255,190,90,1)';
const C_PROFILE_PEAK_LVN     = 'rgba(190,40,255,1)';
const PROFILE_PEAK_WINDOW    = 4;   // levels each side a local peak must top
// Every mode also draws the span's average aVWAP as a dotted line: at each
// bar, the mean of the aVWAPs anchored at every candle from the profile's
// anchor up to that bar (the Alt+. fan's average, over the same span;
// for a ranged profile it stops at the range's end like the other lines).
const C_PROFILE_AVG          = `rgba(${VP_RGB_DEFAULT},1)`;
const PROFILE_AVG_WIDTH      = 2;
const PROFILE_AVG_DASH       = [2, 4];

/** Peak levels of a profile for a display mode, as Map(bin → color): the
 * POC (yellow) always, plus
 *   'hvn'  — every local maximum: a level at least as busy as everything
 *            within PROFILE_PEAK_WINDOW levels each side (bright orange);
 *   'lvn'  — every local minimum, at least as thin, a full node window in
 *            from the profile's edges (its thin top / bottom aren't troughs),
 *            plus the deepest trough by the LVN POC rule (electric violet);
 *   'both' — per HVN / LVN zone (contiguous levels on one side of half the
 *            POC's volume): an orange zone's local maxima and busiest level,
 *            an indigo zone's local minima and deepest trough.
 * Tied runs collapse to their middle. */
/** Wick map peak levels (VP_MODE_WICK), as Map(bin → color): local maxima
 * of the total wick weight — at least as heavy as everything within
 * PROFILE_PEAK_WINDOW levels each side, and ≥ WICK_PEAK_MIN of the largest. */
function wickPeakColors(upper, lower) {
  const n = upper.length, out = new Map(), K = PROFILE_PEAK_WINDOW;
  const tot = upper.map((u, b) => u + lower[b]);
  const top = Math.max(...tot);
  if (!(top > 0)) return out;
  for (let b = 0; b < n; b++) {
    if (tot[b] < WICK_PEAK_MIN * top) continue;
    let ok = true, strict = false;
    for (let j = Math.max(0, b - K); j <= Math.min(n - 1, b + K) && ok; j++) {
      if (j === b) continue;
      if (tot[j] > tot[b]) ok = false; else if (tot[j] !== tot[b]) strict = true;
    }
    if (ok && strict) out.set(b, C_WICK_PEAK);
  }
  return out;
}

/** Liquidity vs volume classes (see LDIV_*) from a volume histogram, its
 * liquidity per bin and each bin's own-data share — any binning (price for
 * '<', σ for the σ-space profile): { D, cls, pocK } as _liqVolBins. */
function liqVolClassify(bins, L, own) {
  const n = bins.length;
  const idx = [];
  for (let k = 0; k < n; k++) if (bins[k] > 0 && L[k] > 0) idx.push(k);
  const rank = vals => {
    const r = new Float64Array(n), o = [...idx].sort((x, y) => vals[x] - vals[y]);
    o.forEach((k, j) => { r[k] = o.length > 1 ? j / (o.length - 1) : 0.5; });
    return r;
  };
  const rL = rank(L), rV = rank(bins);
  // Each level takes the strongest of three scores (each 0 … ½): yellow
  // only where liquidity is in its top half, grey only where volume is,
  // orange where both are and they agree.
  const D = new Array(n).fill(0), cls = new Array(n).fill(LDIV_NONE);
  let pocK = -1;
  for (const k of idx) {
    const liq = Math.max(0, rL[k] - Math.max(rV[k], 0.5));
    const vol = Math.max(0, rV[k] - Math.max(rL[k], 0.5));
    const both = Math.max(0, Math.min(rL[k], rV[k]) - 0.5 - Math.abs(rL[k] - rV[k]));
    const top = Math.max(liq, vol, both);
    if (!(top > 0)) continue;
    if (both === top) { D[k] = both * own[k]; cls[k] = LDIV_BOTH; }
    else if (liq > vol) { D[k] = liq * own[k]; cls[k] = LDIV_LIQ; }
    else { D[k] = -vol * own[k]; cls[k] = LDIV_VOL; }
    if (cls[k] === LDIV_LIQ && (pocK < 0 || D[k] > D[pocK])) pocK = k;
  }
  return { D, cls, pocK };
}

/** The rejection-area filter (see DIFF_KEEP_SHARE), in place on D: zeroes
 * the positive levels outside the largest zones holding DIFF_KEEP_SHARE of
 * all positive D. */
function filterRejectionArea(D) {
  const n = D.length, gap = Math.max(1, Math.round(n * DIFF_ZONE_GAP));
  const zones = [];
  let cur = null, lastPos = -Infinity;
  for (let k = 0; k < n; k++) {
    if (!(D[k] > 0)) continue;
    if (!cur || k - lastPos - 1 > gap) zones.push(cur = { bins: [], area: 0 });
    cur.bins.push(k); cur.area += D[k]; lastPos = k;
  }
  const total = zones.reduce((t, z) => t + z.area, 0);
  if (!(total > 0)) return D;
  zones.sort((x, y) => y.area - x.area);
  let kept = 0;
  for (const z of zones) {
    if (kept >= DIFF_KEEP_SHARE * total) for (const k of z.bins) D[k] = 0;
    kept += z.area;
  }
  return D;
}

/** Rejection vs acceptance peak levels (VP_MODE_DIFF), as Map(bin → color):
 * local maxima of D (≥ DIFF_PEAK_MIN of the largest D) pure white, local
 * minima (≤ DIFF_PEAK_MIN of the most negative) bright orange — each at
 * least as extreme as everything within PROFILE_PEAK_WINDOW levels. */
function diffPeakColors(D) {
  const n = D.length, out = new Map(), K = PROFILE_PEAK_WINDOW;
  for (const [sgn, color] of [[1, C_WICK_PEAK], [-1, C_PROFILE_PEAK_HVN]]) {
    const v = D.map(d => d * sgn), top = Math.max(...v);
    if (!(top > 0)) continue;
    for (let b = 0; b < n; b++) {
      if (v[b] < DIFF_PEAK_MIN * top) continue;
      let ok = true, strict = false;
      for (let j = Math.max(0, b - K); j <= Math.min(n - 1, b + K) && ok; j++) {
        if (j === b) continue;
        if (v[j] > v[b]) ok = false; else if (v[j] !== v[b]) strict = true;
      }
      if (ok && strict) out.set(b, color);
    }
  }
  return out;
}

function profilePeakColors(bins, mode) {
  const n = bins.length, out = new Map();
  const poc = Math.max(...bins);
  if (!(poc > 0)) return out;
  const K = PROFILE_PEAK_WINDOW, W = MANUAL_VP_NODE_WINDOW;
  const hvnOf = b => mode === 'hvn' ? true : mode === 'lvn' ? false : bins[b] / poc >= 0.5;
  // zones ('both' only splits the profile; 'hvn' / 'lvn' are one zone each)
  const zoneOf = new Int32Array(n);
  let z = 0;
  for (let b = 1; b < n; b++) { if (hvnOf(b) !== hvnOf(b - 1)) z++; zoneOf[b] = z; }
  const add = (b, hvn) => out.set(b, bins[b] === poc ? C_PROFILE_LINE_POC : hvn ? C_PROFILE_PEAK_HVN : C_PROFILE_PEAK_LVN);
  // Local extremes within each zone.
  const isPk = new Array(n).fill(false);
  for (let b = 0; b < n; b++) {
    const hvn = hvnOf(b);
    if (!hvn && (b < W || b >= n - W)) continue;
    let ok = true, strict = false;
    for (let j = Math.max(0, b - K); j <= Math.min(n - 1, b + K) && ok; j++) {
      if (j === b) continue;
      if (hvn ? bins[j] > bins[b] : bins[j] < bins[b]) ok = false;
      else if (bins[j] !== bins[b]) strict = true;
    }
    isPk[b] = ok && strict;
  }
  for (let b = 0; b < n; b++) {
    if (!isPk[b]) continue;
    let e = b;
    while (e + 1 < n && isPk[e + 1] && bins[e + 1] === bins[b] && zoneOf[e + 1] === zoneOf[b]) e++;
    add(Math.floor((b + e) / 2), hvnOf(b));
    b = e;
  }
  // Each zone's main peak: orange — its busiest level (middle of a tie);
  // indigo — its deepest trough by the LVN POC rule (bins equal to their full
  // centered node window's min, widest run on ties), else its thinnest level
  // a window in from the edges (else just off them).
  const trough = new Array(n).fill(false);
  for (let i = W; i < n - W; i++) {
    let mn = Infinity;
    for (let j = i - W; j <= i + W; j++) if (bins[j] < mn) mn = bins[j];
    trough[i] = bins[i] === mn;
  }
  for (let zz = 0; zz <= z; zz++) {
    let first = -1, last = -1;
    for (let b = 0; b < n; b++) if (zoneOf[b] === zz) { if (first < 0) first = b; last = b; }
    if (first < 0) continue;
    if (hvnOf(first)) {
      let m = first;
      for (let b = first; b <= last; b++) if (bins[b] > bins[m]) m = b;
      let e = m;
      while (e + 1 <= last && bins[e + 1] === bins[m]) e++;
      add(Math.floor((m + e) / 2), true);
      continue;
    }
    let best = null;
    for (let i = first; i <= last; i++) {
      if (!trough[i]) continue;
      let j = i;
      while (j + 1 <= last && trough[j + 1]) j++;
      if (!best || bins[i] < bins[best[0]] || (bins[i] === bins[best[0]] && j - i > best[1] - best[0])) best = [i, j];
      i = j;
    }
    if (best) { add(Math.floor((best[0] + best[1]) / 2), false); continue; }
    for (const [lo2, hi2] of [[Math.max(first, W), Math.min(last, n - 1 - W)], [Math.max(first, 1), Math.min(last, n - 2)]]) {
      let m = null;
      for (let b = lo2; b <= hi2; b++) if (m == null || bins[b] < bins[m]) m = b;
      if (m != null) { add(m, false); break; }
    }
  }
  // The POC itself, in every mode.
  for (let b = 0; b < n; b++) if (bins[b] === poc) { out.set(b, C_PROFILE_LINE_POC); }
  return out;
}

class ProfileLinePrimitive {
  constructor(engine, entry) {
    this._engine = engine;
    this._entry = entry;
    const renderer = { draw: target => this._draw(target) };
    this._views = [{ renderer: () => renderer, zOrder: () => 'top' }];
  }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._request = requestUpdate; }
  detached() { this._chart = this._series = this._request = null; }
  paneViews() { return this._views; }
  update() { this._request?.(); }

  _draw(target) {
    const entry = this._entry, vp = entry._vp, eng = this._engine;
    if (!this._chart || !this._series || !vp || entry._toIdx == null) return;
    const mode = entry.vpMode;
    const split = mode === VP_MODE_BOTH || mode === VP_MODE_CONNECT, joined = mode === VP_MODE_CONNECT;
    const ts = this._chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    if (!range) return;
    const { lo, bs, bins } = vp;
    const poc = Math.max(...bins);
    if (!(poc > 0)) return;
    const toY = priceToYFn(this._series);
    const toIdx = entry._toIdx;
    const peakColor = entry._peaks ?? new Map();
    const nb = bins.length;
    const binOf = v => Math.floor((v - lo) / bs);
    // Mode coding for a level → {color, width} (see PROFILE_RIBBON_*).
    const C_HVN = `rgba(${VP_RGB_DEFAULT},${PROFILE_RIBBON_ALPHA})`, C_LVN = `rgba(${VP_RGB_LVN},${PROFILE_RIBBON_ALPHA})`;
    const wick = mode === VP_MODE_WICK && vp.upper ? vp : null;
    let wickMax = 0;
    if (wick) for (let b = 0; b < nb; b++) wickMax = Math.max(wickMax, wick.upper[b] + wick.lower[b]);
    const diff = mode === VP_MODE_DIFF && vp.diff ? vp.diff : null;
    let diffMax = 0;
    if (diff) for (const d of diff) diffMax = Math.max(diffMax, Math.abs(d));
    const C_DPOS = `rgba(${WICK_RGB},${PROFILE_RIBBON_ALPHA})`, C_DNEG = `rgba(${VP_RGB_DEFAULT},${PROFILE_RIBBON_ALPHA})`;
    const styleOf = b => {
      if (diff) {
        // Rejection vs acceptance: by D's sign, thickness by |D|.
        const d = b >= 0 && b < nb ? diff[b] : 0;
        const color = (b >= 0 && b < nb && peakColor.get(b)) || (d > 0 ? C_DPOS : C_DNEG);
        return { color, w: Math.max(PROFILE_RIBBON_MIN, PROFILE_RIBBON_MAX * (diffMax > 0 ? Math.abs(d) / diffMax : 0)) };
      }
      if (wick) {
        // Wick map: off-white, thickness by the level's wick weight.
        const t = b >= 0 && b < nb ? wick.upper[b] + wick.lower[b] : 0;
        const color = (b >= 0 && b < nb && peakColor.get(b)) || C_WICK_LINE;
        return { color, w: Math.max(PROFILE_RIBBON_MIN, PROFILE_RIBBON_MAX * (wickMax > 0 ? t / wickMax : 0)) };
      }
      const share = b >= 0 && b < nb ? bins[b] / poc : 0;
      const t = split ? Math.min(1, Math.abs(share - 0.5) * 2) : mode === VP_MODE_LVN ? 1 - share : share;
      const color = (b >= 0 && b < nb && peakColor.get(b))
        || (split ? (share >= 0.5 ? C_HVN : C_LVN) : mode === VP_MODE_LVN ? C_LVN : C_HVN);
      return { color, w: Math.max(PROFILE_RIBBON_MIN, PROFILE_RIBBON_MAX * t) };
    };
    // The anchor's aVWAP, plus the other-side aVWAP when present.
    const lines = [entry.anchorIdx];
    if (entry._otherIdx != null) lines.push(entry._otherIdx);
    // One aVWAP's visible stretch as unbroken polylines of bar points {x, y, v}.
    const vwapAt = (a, i) => {
      const vol = eng._cumVol[i] - (a > 0 ? eng._cumVol[a - 1] : 0);
      return vol > 0 ? (eng._cumPV[i] - (a > 0 ? eng._cumPV[a - 1] : 0)) / vol : NaN;
    };
    const polysOf = (a, tip) => {
      const from = Math.max(a, Math.floor(range.from) - 1), to = Math.min(toIdx, Math.ceil(range.to) + 1);
      const pvBase = a > 0 ? eng._cumPV[a - 1] : 0, volBase = a > 0 ? eng._cumVol[a - 1] : 0;
      const polys = [];
      let cur = null;
      for (let i = from; i <= to; i++) {
        const vol = eng._cumVol[i] - volBase;
        const x = ts.logicalToCoordinate(i);
        const v = vol > 0 ? (eng._cumPV[i] - pvBase) / vol : NaN;
        const y = Number.isNaN(v) || x == null ? null : toY(v);
        if (y == null) { cur = null; continue; }
        if (!cur) {
          polys.push(cur = []);
          // Joined modes: start from the anchor candle's wick tip.
          const yt = i === a && tip != null ? toY(tip) : null;
          if (yt != null) cur.push({ x, y: yt, v: tip });
        }
        cur.push({ x, y, v });
      }
      return polys;
    };
    // Polylines as ribbon polygons, one per run of same-colored stretches.
    const ribbonsOf = polys => {
      const runs = [];
      for (const P of polys) {
        if (P.length < 2) continue;
        // Vertex normals: the average of the adjacent segments' unit normals.
        const segN = [];
        for (let k = 0; k + 1 < P.length; k++) {
          const dx = P[k + 1].x - P[k].x, dy = P[k + 1].y - P[k].y, L = Math.hypot(dx, dy) || 1;
          segN.push([-dy / L, dx / L]);
        }
        const vN = P.map((_, k) => {
          const A = segN[Math.max(0, k - 1)], B = segN[Math.min(segN.length - 1, k)];
          const nx = A[0] + B[0], ny = A[1] + B[1], L = Math.hypot(nx, ny);
          return L > 1e-6 ? [nx / L, ny / L] : B;
        });
        // Stretches within one level: [{b, p0, p1}], p = {x, y, nx, ny}.
        const at = (k, t) => {
          const A = P[k], B = P[k + 1], na = vN[k], nB = vN[k + 1];
          const nx = na[0] + (nB[0] - na[0]) * t, ny = na[1] + (nB[1] - na[1]) * t, L = Math.hypot(nx, ny) || 1;
          return { x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t, nx: nx / L, ny: ny / L };
        };
        let run = null;
        const push = (b, p0, p1) => {
          const st = styleOf(b);
          if (!run || run.color !== st.color) {
            run = { color: st.color, top: [], bot: [] };
            runs.push(run);
          }
          for (const p of [p0, p1]) {
            run.top.push(p.x + p.nx * st.w / 2, p.y + p.ny * st.w / 2);
            run.bot.push(p.x - p.nx * st.w / 2, p.y - p.ny * st.w / 2);
          }
        };
        for (let k = 0; k + 1 < P.length; k++) {
          const v0 = P[k].v, v1 = P[k + 1].v;
          let b = binOf(v0);
          const bEnd = binOf(v1), dir = bEnd > b ? 1 : -1;
          let p0 = at(k, 0);
          while (b !== bEnd) {
            const edge = lo + (dir > 0 ? b + 1 : b) * bs;    // the boundary being crossed
            const t = (edge - v0) / (v1 - v0);
            const p = at(k, t);
            push(b, p0, p);
            b += dir; p0 = p;
          }
          push(b, p0, at(k, 1));
        }
      }
      return runs;
    };
    // Connected: the end-bar connector between the two aVWAPs.
    let connector = [];
    const oIdx = entry._otherIdx;
    // Wick tips (connected mode): the anchor's low if the other side is a
    // high (a valley anchor), else its high; the other side's own extreme.
    const tipOf = a => !joined || oIdx == null ? null
      : a === oIdx ? (entry._otherIsHigh ? eng._highs[a] : eng._lows[a])
      : (entry._otherIsHigh ? eng._lows[a] : eng._highs[a]);
    if (joined && oIdx != null) {
      const xR = ts.logicalToCoordinate(toIdx);
      const vM = vwapAt(entry.anchorIdx, toIdx), vO = vwapAt(oIdx, toIdx);
      const yM = Number.isNaN(vM) ? null : toY(vM), yO = Number.isNaN(vO) ? null : toY(vO);
      if (xR != null && yM != null && yO != null && Math.abs(yM - yO) > 0.5) {
        connector = [[{ x: xR, y: yM, v: vM }, { x: xR, y: yO, v: vO }]];
      }
    }
    // The span's average aVWAP (see C_PROFILE_AVG), as a dotted polyline.
    const avg = entry._avg;
    let avgPath = null;
    if (avg) {
      avgPath = new Path2D();
      let pen = false;
      const from = Math.max(entry.anchorIdx, Math.floor(range.from) - 1), to = Math.min(toIdx, Math.ceil(range.to) + 1);
      for (let i = from; i <= to; i++) {
        const x = ts.logicalToCoordinate(i);
        const y = Number.isNaN(avg[i]) || x == null ? null : toY(avg[i]);
        if (y == null) { pen = false; continue; }
        if (pen) avgPath.lineTo(x, y); else { avgPath.moveTo(x, y); pen = true; }
      }
    }
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      for (const polys of [...lines.map(a => polysOf(a, tipOf(a))), connector]) {
        for (const r of ribbonsOf(polys)) {
          ctx.fillStyle = r.color;
          ctx.beginPath();
          ctx.moveTo(r.top[0], r.top[1]);
          for (let q = 2; q < r.top.length; q += 2) ctx.lineTo(r.top[q], r.top[q + 1]);
          for (let q = r.bot.length - 2; q >= 0; q -= 2) ctx.lineTo(r.bot[q], r.bot[q + 1]);
          ctx.closePath();
          ctx.fill();
        }
      }
      if (avgPath) {
        ctx.strokeStyle = C_PROFILE_AVG;
        ctx.lineWidth = PROFILE_AVG_WIDTH;
        ctx.setLineDash(PROFILE_AVG_DASH);
        ctx.stroke(avgPath);
      }
      ctx.restore();
    });
  }
}

/** volumePulse's broad level as 0 … 1 over LINE_VOL_RATIO. */
export function pulseLevel(level) {
  const [lo, hi] = LINE_VOL_RATIO;
  return Math.max(0, Math.min(1, (level - lo) / (hi - lo)));
}

/** volumePulse's spike as a color: dim → full volume orange over the first
 * half of LINE_SPIKE_Z, orange → white-hot over the second. */
export function pulseSpikeColor(z) {
  const [z0, z1] = LINE_SPIKE_Z;
  const t = Math.round(Math.max(0, Math.min(1, (z - z0) / (z1 - z0))) * LINE_LEVELS) / LINE_LEVELS;
  const alpha = LINE_SPIKE_DIM + (1 - LINE_SPIKE_DIM) * Math.min(1, t * 2);
  const hot = Math.max(0, t * 2 - 1);
  return `rgba(${ORANGE_RGB.map((q, k) => Math.round(q + (LINE_SPIKE_RGB[k] - q) * hot)).join(',')},${alpha.toFixed(3)})`;
}

/** Draws a '.' / Shift+. line in its clicked style (see LINE_STYLES), its own
 * series transparent. Off in the plain style and in the fan-shape step. */
class LineStylePrimitive {
  constructor(entry) {
    this._entry = entry;
    const renderer = { draw: target => this._draw(target) };
    this._views = [{ renderer: () => renderer, zOrder: () => 'normal' }];
  }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._request = requestUpdate; }
  detached() { this._chart = this._series = this._request = null; }
  paneViews() { return this._views; }
  update() { this._request?.(); }

  _draw(target) {
    const e = this._entry, ln = e._line;
    if (!this._chart || !this._series || !ln || e.shape) return;
    const ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    const toY = priceToYFn(this._series);
    const from = Math.max(ln.from, Math.floor(range.from) - 1), to = Math.min(ln.to, Math.ceil(range.to) + 1);
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'butt';
      let prev = null, run = null;   // run: the style of the stroke being built
      for (let i = from; i <= to; i++) {
        const v = ln.value[i - ln.from], x = ts.logicalToCoordinate(i);
        const y = Number.isNaN(v) || x == null ? null : toY(v);
        if (y == null) { if (run) ctx.stroke(); run = prev = null; continue; }
        if (prev) {
          const st = ln.style[i - ln.from];
          if (!run || run.color !== st.color || run.width !== st.width) {
            if (run) ctx.stroke();
            ctx.beginPath();
            ctx.strokeStyle = st.color;
            ctx.lineWidth = st.width;
            ctx.moveTo(prev.x, prev.y);
            run = st;
          }
          ctx.lineTo(x, y);
        }
        prev = { x, y };
      }
      if (run) ctx.stroke();
      ctx.restore();
    });
  }
}

export class DynamicVWAPEngine {
  /**
   * @param {object} lwChart  — raw LightweightCharts chart instance
   */
  constructor(lwChart) {
    this._chart   = lwChart;
    this._bars    = [];
    this._highs   = null;   // Float64Array — bar highs for PMM peak detection
    this._lows    = null;   // Float64Array — bar lows  for PMM valley detection
    this._closes  = null;   // Float64Array — bar closes, for ATR (curve coloring)
    this._atrCache = {};    // period -> Float64Array, memoized across reveal() calls
    this._cumPV   = null;   // Float64Array — cumulative (typical_price × volume)
    this._cumVol  = null;   // Float64Array — cumulative volume
    this._peaks   = [];
    this._valleys = [];
    this._qqEvts  = [];     // [{committed_bar, anchor_bar, direction}] sorted by committed_bar
    this._maxP    = 0;
    this._maxV    = 0;
    this._maxQQ   = 0;
    this._peaksHalf   = 0;
    this._valleysHalf = 0;
    this._pPool   = [];
    this._vPool   = [];
    this._qbPool  = [];     // LineSeries pool — QQEMOD bear anchors (teal)
    this._qlPool  = [];     // LineSeries pool — QQEMOD bull anchors (red)
    // Generic anchor pools for OB / BoS / CHoCH / gap / peaks / valleys aVWAPs
    this._anchorPools = {};
    // PMM — recomputed via greedyExtrema at every reveal(n)
    // Array of {valleys, peaks, maxAnchors, spacing, vSeries[], pSeries[]}
    this._pmmPools = [];
    // Manual (click-placed) anchors — ephemeral, keyed by anchor bar index
    // Manual anchors by unique id ('m1', 'm2', ...) — not by bar index, so
    // different kinds (plain '.', '.' '.' stdev, '<' profile) can share
    // a candle. Each entry carries its own anchorIdx and kind.
    this._manualSeries = {};
    this._manualSeq    = 0;
    this._manualOrder  = []; // anchor ids (or {fan} entries) in placement order, for undo (LIFO)
    this._manualFans   = []; // Alt+. fans (see createManualFan)
    this._lastN = 0; // last n passed to reveal() — for clamping a hold-and-drag's end point
  }

  // ── Setup ──────────────────────────────────────────────────────────────────

  _series(color, width = 2, lineStyle = 0) {
    return this._chart.addSeries(LightweightCharts.LineSeries, {
      color,
      lineWidth:              width,
      lineStyle,
      priceLineVisible:       false,
      lastValueVisible:       false,
      crosshairMarkerVisible: false,
    });
  }

  _buildPools() {
    this._destroyPools();
    this._pPool  = Array.from({ length: this._maxP  }, () => this._series(C_PEAK));
    this._vPool  = Array.from({ length: this._maxV  }, () => this._series(C_VALLEY));
    this._qbPool = Array.from({ length: this._maxQQ }, () => this._series(C_QQ_BEAR, 1));
    this._qlPool = Array.from({ length: this._maxQQ }, () => this._series(C_QQ_BULL, 1));
  }

  _destroyPools() {
    for (const s of [...this._pPool, ...this._vPool, ...this._qbPool, ...this._qlPool]) {
      try { this._chart.removeSeries(s); } catch (_) {}
    }
    this._pPool = []; this._vPool = []; this._qbPool = []; this._qlPool = [];
    for (const pool of Object.values(this._anchorPools)) {
      for (const s of pool.series) { try { this._chart.removeSeries(s); } catch (_) {} }
      for (const slotBands of pool.bands || []) {
        for (const band of slotBands) {
          try { this._chart.removeSeries(band.upper); } catch (_) {}
          try { this._chart.removeSeries(band.lower); } catch (_) {}
        }
      }
    }
    this._anchorPools = {};
    for (const p of this._pmmPools) {
      for (const s of [...p.vSeries, ...p.pSeries]) { try { this._chart.removeSeries(s); } catch (_) {} }
    }
    this._pmmPools = [];
    for (const entry of Object.values(this._manualSeries)) this._removeManualEntry(entry);
    this._manualSeries = {};
    this._manualOrder  = [];
    for (const fan of this._manualFans) this._removeFan(fan);
    this._manualFans = [];
  }

  // ── Manual (click-placed) anchors ───────────────────────────────────────

  /** Tear down one manual anchor's vwap line + any stdev band series + any paired profile + its other-side aVWAP. */
  _removeManualEntry(entry) {
    for (const kid of Object.values(entry.pairKids ?? {})) this._removeManualEntry(kid);
    if (entry.profileLinePrim) { try { entry.vwap.detachPrimitive(entry.profileLinePrim); } catch (_) {} }
    if (entry.shapePrim) { try { entry.vwap.detachPrimitive(entry.shapePrim); } catch (_) {} }
    if (entry.sigPrim) { try { entry.vwap.detachPrimitive(entry.sigPrim); } catch (_) {} }
    if (entry.linePrim) { try { entry.vwap.detachPrimitive(entry.linePrim); } catch (_) {} }
    try { this._chart.removeSeries(entry.vwap); } catch (_) {}
    for (const band of entry.bands) {
      try { this._chart.removeSeries(band.upper); } catch (_) {}
      try { this._chart.removeSeries(band.lower); } catch (_) {}
    }
    if (entry.profile) { try { this._chart.removeSeries(entry.profile); } catch (_) {} }
    if (entry.otherSide?.line) { try { this._chart.removeSeries(entry.otherSide.line); } catch (_) {} }
  }

  /**
   * Volume-at-price histogram over [anchorIdx, toIdx] — same binning
   * technique as volume_profile.py's own _histogram (each bar's volume
   * distributed evenly across its own high-low range, into numBins equal
   * price buckets over the window's real nonzero-volume extent), ported
   * here against the already-built _highs/_lows/_volumes Float64Arrays
   * instead of a fresh numpy slice. Returns null if the range has no real
   * volume to build a histogram from.
   */
  _vpHistogram(anchorIdx, toIdx, numBins, grid = null) {
    let priceMin = Infinity, priceMax = -Infinity, any = false;
    for (let i = anchorIdx; i <= toIdx; i++) {
      if (this._volumes[i] > 0) {
        any = true;
        if (this._lows[i]  < priceMin) priceMin = this._lows[i];
        if (this._highs[i] > priceMax) priceMax = this._highs[i];
      }
    }
    // grid ({ priceMin, binSize }): fixed price levels (a developing row's).
    if (grid) { if (!any) return null; priceMin = grid.priceMin; }
    else if (!Number.isFinite(priceMin) || priceMax <= priceMin) return null;

    const binSize = grid ? grid.binSize : (priceMax - priceMin) / numBins;
    const bins = new Float64Array(numBins);
    for (let i = anchorIdx; i <= toIdx; i++) {
      const vol = this._volumes[i];
      if (vol <= 0) continue;
      const loBin = Math.max(0, Math.min(numBins - 1, Math.floor((this._lows[i]  - priceMin) / binSize)));
      const hiBin = Math.max(0, Math.min(numBins - 1, Math.floor((this._highs[i] - priceMin) / binSize)));
      const perBin = vol / (hiBin - loBin + 1);
      for (let b = loBin; b <= hiBin; b++) bins[b] += perBin;
    }
    return { priceMin, binSize, bins };
  }

  /** Wick map over [anchorIdx, toIdx] on the profile's bins (priceMin,
   * binSize, numBins from _vpHistogram): { upper, lower, body } per-bin
   * volume from upper wicks, lower wicks and bodies — see WICK_* / DIFF_*. */
  _wickHistogram(anchorIdx, toIdx, priceMin, binSize, numBins) {
    const upper = new Float64Array(numBins), lower = new Float64Array(numBins), body = new Float64Array(numBins);
    for (let i = anchorIdx; i <= toIdx; i++) this._addWickBar(i, priceMin, binSize, upper, lower, body);
    return { upper, lower, body };
  }

  /** Add bar i's volume to price bins (priceMin, binSize; the arrays'
   * length), split by the share of its range each part covers: upper wick
   * to upper, lower wick to lower, body to body. */
  _addWickBar(i, priceMin, binSize, upper, lower, body) {
    const v = this._volumes[i], h = this._highs[i], l = this._lows[i], rng = h - l;
    if (!(v > 0) || !(rng > 0)) return;
    const n = body.length;
    const add = (arr, a, b, w) => {
      if (!(b > a) || !(w > 0)) return;
      const b0 = Math.max(0, Math.floor((a - priceMin) / binSize)), b1 = Math.min(n - 1, Math.floor((b - priceMin) / binSize));
      for (let k = b0; k <= b1; k++) {
        const lo = priceMin + k * binSize, ov = Math.min(lo + binSize, b) - Math.max(lo, a);
        if (ov > 0) arr[k] += w * ov / (b - a);
      }
    };
    const top = Math.max(this._opens[i], this._closes[i]), bot = Math.min(this._opens[i], this._closes[i]);
    add(upper, top, h, v * (h - top) / rng);
    add(lower, l, bot, v * (bot - l) / rng);
    add(body, bot, top, v * (top - bot) / rng);
  }

  /** Rejection vs acceptance per level (see DIFF_*) on the given bins:
   * { total (volume per level), D (wick share − volume share), its
   * rejection side cut to the rejection area (see DIFF_KEEP_SHARE) }. */
  _rejectionBins(anchorIdx, toIdx, priceMin, binSize, numBins) {
    const { upper, lower, body } = this._wickHistogram(anchorIdx, toIdx, priceMin, binSize, numBins);
    let W = 0, V = 0;
    const wickV = Array.from(upper, (u, b) => u + lower[b]);
    const total = wickV.map((w, b) => w + body[b]);
    for (let b = 0; b < numBins; b++) { W += wickV[b]; V += total[b]; }
    const D = filterRejectionArea(total.map((v, b) => (W > 0 ? wickV[b] / W : 0) - (V > 0 ? v / V : 0)));
    return { total, D };
  }

  /** Liquidity per level (see LIQ_*) on the given bins: mean volume per
   * ATR of range of the bars through it, overlap-weighted and shrunk —
   * { L, own }: also the share of each level's L that's its own data
   * rather than the shrink. */
  _liquidityBins(anchorIdx, toIdx, priceMin, binSize, numBins) {
    const atr = this._getAtr(LIQ_ATR_PERIOD);
    const num = new Float64Array(numBins), den = new Float64Array(numBins);
    let sumL = 0, sumW = 0;
    for (let i = anchorIdx; i <= toIdx; i++) {
      const v = this._volumes[i];
      if (!(v > 0)) continue;
      const h = this._highs[i], l = this._lows[i];
      const rng = Math.max(h - l, binSize);
      const L = v / (rng / (Number.isNaN(atr[i]) ? rng : atr[i]));
      // Spread over [mid − rng/2, mid + rng/2] (= [l, h] unless floored).
      const mid = (h + l) / 2, a = mid - rng / 2, b = mid + rng / 2;
      const b0 = Math.max(0, Math.floor((a - priceMin) / binSize)), b1 = Math.min(numBins - 1, Math.floor((b - priceMin) / binSize));
      for (let k = b0; k <= b1; k++) {
        const lo = priceMin + k * binSize, ov = Math.min(lo + binSize, b) - Math.max(lo, a);
        if (ov > 0) { num[k] += L * ov; den[k] += ov; sumL += L * ov; sumW += ov; }
      }
    }
    const mean = sumW > 0 ? sumL / sumW : 0, prior = LIQ_PRIOR_VISITS * binSize;
    return {
      L: Array.from(num, (n, k) => (den[k] > 0 ? (n + prior * mean) / (den[k] + prior) : 0)),
      own: Array.from(den, d => d / (d + prior)),
    };
  }

  /** Liquidity vs volume per level (see LDIV_*) on a volume profile's bins:
   * { D (each level's winning score, scaled by its own-data share — negative
   * for volume-only), cls (LDIV_NONE / _LIQ / _VOL / _BOTH per level), pocK
   * (the strongest liquidity-only level, or -1) }. */
  _liqVolBins(anchorIdx, toIdx, priceMin, binSize, bins) {
    const { L, own } = this._liquidityBins(anchorIdx, toIdx, priceMin, binSize, bins.length);
    return liqVolClassify(bins, L, own);
  }


  /** Liquidity vs volume profile of [anchorIdx, toIdx] on numBins levels over
   * its price range (candle colorings): { priceMin, binSize, D, cls, max
   * (the largest |D|), rgb (per class) } — or null. */
  liqVolProfile(anchorIdx, toIdx, numBins) {
    const hist = this._vpHistogram(anchorIdx, toIdx, numBins);
    if (!hist) return null;
    const { priceMin, binSize, bins } = hist;
    const { D, cls } = this._liqVolBins(anchorIdx, toIdx, priceMin, binSize, bins);
    let max = 0;
    for (const d of D) if (Math.abs(d) > max) max = Math.abs(d);
    return { priceMin, binSize, D, cls, max, rgb: LDIV_CLASS_RGB };
  }

  /** Rejection vs acceptance profile of [anchorIdx, toIdx] on numBins levels
   * over its price range (candle colorings): { priceMin, binSize, D, posMax,
   * negMax, longMin } — the largest positive D, the largest |negative| D, and
   * the D a rejection level must beat to be a long (unfaded) bar (see
   * DIFF_MIN_LENGTH) — or null. */
  rejectionProfile(anchorIdx, toIdx, numBins) {
    const hist = this._vpHistogram(anchorIdx, toIdx, numBins);
    if (!hist) return null;
    const { priceMin, binSize } = hist;
    const { D } = this._rejectionBins(anchorIdx, toIdx, priceMin, binSize, numBins);
    let posMax = 0, negMax = 0;
    for (const d of D) { if (d > posMax) posMax = d; if (-d > negMax) negMax = -d; }
    return { priceMin, binSize, D, posMax, negMax, longMin: DIFF_MIN_LENGTH * posMax };
  }

  /** Point of Control + Value Area bounds — same expand-from-the-peak-bin
   * algorithm as volume_profile.py's own _poc_value_area. */
  _vpPocValueArea(priceMin, binSize, bins, targetPct) {
    const n = bins.length;
    let total = 0, pocBin = 0, pocVol = -Infinity;
    for (let b = 0; b < n; b++) {
      total += bins[b];
      if (bins[b] > pocVol) { pocVol = bins[b]; pocBin = b; }
    }
    const poc = priceMin + (pocBin + 0.5) * binSize;
    if (total <= 0) return { poc, vah: poc, val: poc };

    const target = total * targetPct;
    let lo = pocBin, hi = pocBin, acc = bins[pocBin];
    while (acc < target && (lo > 0 || hi < n - 1)) {
      const volBelow = lo > 0     ? bins[lo - 1] : -1;
      const volAbove = hi < n - 1 ? bins[hi + 1] : -1;
      if (volAbove >= volBelow) { hi++; acc += bins[hi]; }
      else                      { lo--; acc += bins[lo]; }
    }
    return { poc, val: priceMin + lo * binSize, vah: priceMin + (hi + 1) * binSize };
  }

  /** LVN-emphasis POC — same rule as volume_profile.py's _lvn_poc: midpoint
   * of the deepest local trough (bins equal to their own full centered
   * window's min, tied runs collapsed), widest run on ties; edge bins never
   * get a full window, so the line can't pin to the profile's thin top or
   * bottom. Falls back to the thinnest interior bin. */
  _vpLvnPoc(priceMin, binSize, bins, nodeWindow) {
    const n = bins.length;
    const isLvn = new Array(n).fill(false);
    for (let i = nodeWindow; i < n - nodeWindow; i++) {
      let mn = Infinity;
      for (let j = i - nodeWindow; j <= i + nodeWindow; j++) if (bins[j] < mn) mn = bins[j];
      isLvn[i] = bins[i] === mn;
    }
    let best = null;
    for (let i = 0; i < n; i++) {
      if (!isLvn[i]) continue;
      let j = i;
      while (j + 1 < n && isLvn[j + 1]) j++;
      if (!best || bins[i] < bins[best[0]] || (bins[i] === bins[best[0]] && j - i > best[1] - best[0])) best = [i, j];
      i = j;
    }
    if (best) return priceMin + (best[0] + best[1] + 1) / 2 * binSize;
    let minBin = n > 2 ? 1 : 0;
    for (let b = minBin; b < (n > 2 ? n - 1 : n); b++) if (bins[b] < bins[minBin]) minBin = b;
    return priceMin + (minBin + 0.5) * binSize;
  }

  /** Build the {lo, bs, bins, ...} payload VolumeProfileSeries expects, or
   * null if there's no real volume in [anchorIdx, toIdx] yet to show. lvn
   * switches it to LVN emphasis (see MANUAL_VP_LVN_LOCALITY). */
  _vpPayload(anchorIdx, toIdx, lvn = false, wick = false, diff = false, liq = false, ldiv = false, grid = null) {
    const hist = this._vpHistogram(anchorIdx, toIdx, MANUAL_VP_NUM_BINS, grid);
    if (!hist) return null;
    const { priceMin, binSize, bins } = hist;
    // The off-white modes' own POC: the middle of their heaviest level (drawn off-white).
    const ownPoc = arr => {
      let m = 0;
      for (let b = 1; b < arr.length; b++) if (arr[b] > arr[m]) m = b;
      return arr[m] > 0 ? priceMin + (m + 0.5) * binSize : null;
    };
    // Liquidity / liquidity vs volume — drawn through the diff bars.
    const ownBars = (D, pos, neg, alpha, poc = ownPoc(D)) => ({
      lo: priceMin, bs: binSize, bins: Array.from(bins), fillOpacity: MANUAL_VP_FILL_OPACITY,
      showHistogram: false, directionalColor: false, barStyle: 'bars', poc, pocRgb: pos,
      heatmapContrast: 1, heatmapEmphasis: 'hvn', heatmapLocality: 0, nodeWindow: MANUAL_VP_NODE_WINDOW,
      diffBins: D, diffPosRgb: pos, diffNegRgb: neg, diffAlpha: alpha,
    });
    if (ldiv) {
      // Liquidity vs volume (VP_MODE_LDIV).
      const { D, cls, pocK } = this._liqVolBins(anchorIdx, toIdx, priceMin, binSize, bins);
      return { ...ownBars(D, LDIV_POS_RGB, LDIV_NEG_RGB, LDIV_ALPHA,
        pocK >= 0 ? priceMin + (pocK + 0.5) * binSize : null),
        diffColors: cls.map(c => (c === LDIV_BOTH ? LDIV_BOTH_RGB : null)), diffNegAlpha: LDIV_DIM_ALPHA };
    }
    if (liq) {
      // Liquidity (VP_MODE_LIQ): drawn through the diff bars (all positive).
      const { L } = this._liquidityBins(anchorIdx, toIdx, priceMin, binSize, MANUAL_VP_NUM_BINS);
      const sorted = L.filter(x => x > 0).sort((x, y) => x - y);
      const base = sorted.length ? sorted[Math.floor(LIQ_BASE_PCTL * (sorted.length - 1))] : 0;
      for (let k = 0; k < L.length; k++) L[k] = Math.max(0, L[k] - base);
      return ownBars(L, LIQ_RGB, null, LIQ_ALPHA);
    }
    if (diff) {
      // Rejection vs acceptance (VP_MODE_DIFF): D = wick share − volume share per level.
      const { total, D } = this._rejectionBins(anchorIdx, toIdx, priceMin, binSize, MANUAL_VP_NUM_BINS);
      const dMax = Math.max(0, ...D);
      const alphas = D.map(d => (d > 0 && d <= DIFF_MIN_LENGTH * dMax ? DIFF_FADED_ALPHA : null));
      return {
        lo: priceMin, bs: binSize, bins: total, fillOpacity: MANUAL_VP_FILL_OPACITY,
        showHistogram: false, directionalColor: false, barStyle: 'bars', poc: ownPoc(D), pocRgb: WICK_RGB,
        heatmapContrast: 1, heatmapEmphasis: 'hvn', heatmapLocality: 0, nodeWindow: MANUAL_VP_NODE_WINDOW,
        diffBins: D, diffPosRgb: WICK_RGB, diffAlpha: DIFF_ALPHA, diffAlphas: alphas,
      };
    }
    if (wick) {
      // Wick map (VP_MODE_WICK): wick bars and their own POC — no volume histogram.
      const { upper, lower } = this._wickHistogram(anchorIdx, toIdx, priceMin, binSize, MANUAL_VP_NUM_BINS);
      const wickTotal = Array.from(upper, (u, b) => u + lower[b]);
      return {
        lo: priceMin, bs: binSize, bins: Array.from(bins), fillOpacity: MANUAL_VP_FILL_OPACITY,
        showHistogram: false, directionalColor: false, barStyle: 'bars', poc: ownPoc(wickTotal), pocRgb: WICK_RGB,
        heatmapContrast: 1, heatmapEmphasis: 'hvn', heatmapLocality: 0, nodeWindow: MANUAL_VP_NODE_WINDOW,
        wickUpper: Array.from(upper), wickLower: Array.from(lower), wickRgb: WICK_RGB, wickAlpha: WICK_FILL_ALPHA,
      };
    }
    // Just POC, no Value Area — the dashed VAH/VAL lines and the dimming
    // VolumeProfileSeries applies to bars outside the value area both come
    // from passing vah/val, so omitting them (poc is a plain solid line,
    // unaffected) gives every bar the same flat fillOpacity with no dashes.
    const poc = lvn
      ? this._vpLvnPoc(priceMin, binSize, bins, MANUAL_VP_NODE_WINDOW)
      : this._vpPocValueArea(priceMin, binSize, bins, MANUAL_VP_VALUE_AREA_PCT).poc;
    // heatmapContrast 1 = plain proportional widths — the renderer's own
    // default (2.0) is tuned for the indicator's heatmap, not this tool.
    return {
      lo: priceMin, bs: binSize, bins: Array.from(bins), fillOpacity: MANUAL_VP_FILL_OPACITY,
      showHistogram: true, directionalColor: false, barStyle: 'bars', poc,
      heatmapContrast: 1, heatmapEmphasis: lvn ? 'lvn' : 'hvn',
      heatmapLocality: lvn ? MANUAL_VP_LVN_LOCALITY : 0, nodeWindow: MANUAL_VP_NODE_WINDOW,
    };
  }

  /** The manual entry of `kind` whose anchor — or, for a ranged one, its
   * end — is closest to barIdx within `tolerance` bars (newest on a tie),
   * or null: what a repeat key press over it cycles. */
  _manualEntryAt(barIdx, kind, tolerance = 2) {
    let best = null, bestDist = Infinity;
    for (const id of this._manualOrder) {
      const entry = typeof id === 'string' ? this._manualSeries[id] : null;
      if (!entry || entry.kind !== kind || entry.altPair != null || entry.owned) continue;   // Alt+, pairs answer only Alt+,; Shift+B's own heatmap none
      const dist = Math.min(Math.abs(entry.anchorIdx - barIdx),
        entry.fixedEnd != null ? Math.abs(entry.fixedEnd - barIdx) : Infinity);
      if (dist <= tolerance && dist <= bestDist) { best = entry; bestDist = dist; }
    }
    return best;
  }

  /** Shift+B's combo step (chart.js _syncKnotHeat): its own Ctrl+, heatmap
   * from anchorIdx (to fixedEnd, or following the current bar), in the
   * rejection vs acceptance mode with its developing view on (the Shift+click
   * view). Owned: no key or undo step reaches it (_manualEntryAt skips it);
   * dropped with dropOwnedHeat. Returns the entry. */
  createOwnedHeat(anchorIdx, toIdx, fixedEnd = null) {
    if (anchorIdx == null || anchorIdx < 0 || anchorIdx >= this._bars.length) return null;
    const entry = this._createManualAnchor(anchorIdx, toIdx, false, 'heat', fixedEnd);
    entry.owned = true;
    entry.vpMode = VP_MODE_DIFF;
    entry.vpDev = true;
    this._renderManualEntry(anchorIdx, entry);
    return entry;
  }

  /** Remove a heatmap made by createOwnedHeat. */
  dropOwnedHeat(entry) { if (entry) this._dropManualEntry(entry); }

  /** Remove a manual entry and its undo step. */
  _dropManualEntry(entry) {
    const id = Object.keys(this._manualSeries).find(k => this._manualSeries[k] === entry);
    if (id == null) return;
    this._removeManualEntry(entry);
    delete this._manualSeries[id];
    const i = this._manualOrder.indexOf(id);
    if (i !== -1) this._manualOrder.splice(i, 1);
  }

  /** withProfile: false; true / 'vp' — a Volume Profile alone ('<');
   * 'heat' — the same profile as a heatmap (Ctrl+,); 'lines' — the
   * profile-coded aVWAP set alone (Shift+M); 'avg' — the average aVWAP
   * alone (Shift+., see C_AVG_ANCHOR). */
  static _manualKind(withStdev, withProfile) {
    return withProfile === 'avg' ? 'avg' : withProfile === 'lines' ? 'lines' : withProfile === 'heat' ? 'heat'
      : withProfile ? 'profile' : withStdev ? 'stdev' : 'plain';
  }

  /**
   * Place or remove a manually-anchored VWAP at anchorIdx, drawn out to
   * toIdx. withStdev also draws vwap +/- k*stdev bands (a second '.') around it —
   * see _vwapStdevBands. withProfile (',' ',' or '<') also pairs a Volume Profile
   * with it, same anchor-to-toIdx span, removed together as one unit.
   * Returns true if an anchor was added, false if an existing one of the
   * same kind (plain / bands / profile) was removed.
   */
  toggleManualAnchor(anchorIdx, toIdx, withStdev = false, withProfile = false) {
    if (anchorIdx == null || anchorIdx < 0 || anchorIdx >= this._bars.length) return null;
    const kind = DynamicVWAPEngine._manualKind(withStdev, withProfile);
    // A repeat press of the key that made a bands / profile anchor, over its
    // anchor (or a ranged one's end), cycles its display mode, and past the
    // last mode removes it — as Shift+K / Shift+J cycle the candle coloring
    // back to standard. The next press starts the cycle over.
    // '.' cycles plain → + stdev bands → fan shape by σ zone → σ-space
    // volume profile → σ-space liquidity vs volume → σ-space wick map →
    // σ-space rejection vs acceptance → removed.
    if (kind === 'plain') {
      const entry = this._manualEntryAt(anchorIdx, 'plain') ?? this._manualEntryAt(anchorIdx, 'stdev');
      if (entry?.kind === 'plain') { this._addStdevBands(entry); return 'cycled'; }
      if (entry && !entry.shape && !entry.sigProf) { this._showFanShape(entry); return 'cycled'; }
      if (entry && !entry.sigProf) { this._showSigmaProfile(entry); return 'cycled'; }
      if (entry && this._nextSigmaMode(entry)) return 'cycled';
      if (entry && !entry.pair) { this._showPair(entry); return 'cycled'; }
      if (entry) { this._dropManualEntry(entry); return false; }
    } else if (kind === 'avg') {
      // Shift+. cycles average aVWAP → + its stdev bands → fan shape by σ
      // zone → σ-space volume profile → σ-space liquidity vs volume →
      // σ-space wick map → σ-space rejection vs acceptance → removed.
      const entry = this._manualEntryAt(anchorIdx, kind);
      if (entry && !entry.bands.length && !entry.shape && !entry.sigProf) { this._addStdevBands(entry); return 'cycled'; }
      if (entry && !entry.shape && !entry.sigProf) { this._showFanShape(entry); return 'cycled'; }
      if (entry && !entry.sigProf) { this._showSigmaProfile(entry); return 'cycled'; }
      if (entry && this._nextSigmaMode(entry)) return 'cycled';
      if (entry && !entry.pair) { this._showPair(entry); return 'cycled'; }
      if (entry) { this._dropManualEntry(entry); return false; }
    } else {
      const entry = this._manualEntryAt(anchorIdx, kind);
      if (entry) {
        if (this._cycleProfileMode(entry)) return 'cycled';
        // '<' / Ctrl+, : the high / low pair after the last mode.
        if (!entry.lines && !entry.pair) { this._showPair(entry); return 'cycled'; }
        this._dropManualEntry(entry);
        return false;
      }
    }
    this._createManualAnchor(anchorIdx, toIdx, withStdev, withProfile, null);
    return true;
  }

  /**
   * Create a manual anchor spanning the fixed range [anchorIdx, toIdx] —
   * used when ',' marked anchorIdx as a range-start and '.'/',' again
   * then finalizes it at toIdx (see replay.js's ',' and '.' keydown
   * handling). Unlike toggleManualAnchor, this always creates — it never
   * toggles off an existing nearby anchor, since ',' then '.' is a
   * distinct enough gesture from a plain tap that silently removing
   * something would be surprising.
   */
  createRangedManualAnchor(anchorIdx, toIdx, withStdev = false, withProfile = false) {
    if (anchorIdx == null || anchorIdx < 0 || anchorIdx >= this._bars.length) return null;
    if (toIdx == null || toIdx < 0 || toIdx >= this._bars.length) return null;
    const lo = Math.min(anchorIdx, toIdx), hi = Math.max(anchorIdx, toIdx);
    this._createManualAnchor(lo, hi, withStdev, withProfile, hi);
    return true;
  }

  /** Bar i's liquidity for the ranked fan's 'liq' / 'liqfrac' (see
   * FAN_LIQ_RANGE_FLOOR): volume / range in ATR, 0 at no volume. */
  _barLiq(i) {
    const v = this._volumes[i];
    if (!(v > 0)) return 0;
    const atr = this._getAtr(LIQ_ATR_PERIOD)[i];
    return Number.isNaN(atr) || !(atr > 0) ? v : v / Math.max((this._highs[i] - this._lows[i]) / atr, FAN_LIQ_RANGE_FLOOR);
  }

  /**
   * Crossing tallies for every anchor in [from, to] — its aVWAP's line, or
   * with avg its average aVWAP's — over the bars after it up to `to` (see
   * MAXVOL_FRAC_MIN_SPAN): crossed (volume of the bars whose high–low range the line
   * passes through), wicks / bodies (how many of those it passes through a
   * wick / the body), liq (the summed liquidity L of the crossed bars, see
   * _barLiq); for the span, cumL (L summed over its bars from+1 … from+k,
   * by k).
   * One pass: for each bar t, the aVWAPs of every anchor
   * up to it, newest first, so a running sum gives the average aVWAPs too.
   * O(span²). Arrays indexed by anchor − from.
   */
  _crossScores(from, to, avg = false) {
    const cumPV = this._cumPV, cumVol = this._cumVol, hiA = this._highs, loA = this._lows, volA = this._volumes;
    const opA = this._opens, clA = this._closes;
    const span = Math.max(0, to - from + 1);
    const crossed = new Float64Array(span), wicks = new Float64Array(span), bodies = new Float64Array(span);
    const lowW = new Float64Array(span);   // of wicks: lower-wick crossings (line below the body)
    const liq = new Float64Array(span), cumL = new Float64Array(span);
    let sumL = 0;
    for (let t = from + 1; t <= to; t++) {
      const v = volA[t] > 0 ? volA[t] : 0, lo = loA[t], hi = hiA[t];
      const Lt = this._barLiq(t);
      cumL[t - from] = sumL += Lt;
      const top = Math.max(opA[t], clA[t]), bot = Math.min(opA[t], clA[t]);
      let sum = 0, cnt = 0;
      for (let a = t; a >= from; a--) {
        const cv = cumVol[t] - (a > 0 ? cumVol[a - 1] : 0);
        let vw = NaN;
        if (cv > 0) { vw = (cumPV[t] - (a > 0 ? cumPV[a - 1] : 0)) / cv; sum += vw; cnt++; }
        if (a === t) continue;                       // the anchor bar itself doesn't count
        const line = avg ? (cnt ? sum / cnt : NaN) : vw;
        if (!(line >= lo && line <= hi)) continue;
        const k = a - from;
        crossed[k] += v;
        liq[k] += Lt;
        if (line >= bot && line <= top) bodies[k]++;
        else { wicks[k]++; if (line < bot) lowW[k]++; }
      }
    }
    return { from, to, crossed, wicks, bodies, lowW, liq, cumL };
  }

  /** Anchor a's score under `mode` ('vol' / 'volfrac' / 'wick' /
   * 'wickfrac', see MAXVOL_FRAC_MIN_SPAN; 'liq' / 'liqfrac', see FAN_RANK_MODES) from
   * _crossScores tallies, or null where it can't be scored (no bars after
   * it; in the share modes too few bars / crossings). Also returns a short
   * label for the score. */
  _crossScore(cs, a, mode) {
    const { from, to } = cs, k = a - from;
    if (a >= to) return null;
    const fmt = x => (x >= 1e9 ? `${(x / 1e9).toFixed(2)}B` : x >= 1e6 ? `${(x / 1e6).toFixed(1)}M` : x >= 1e3 ? `${(x / 1e3).toFixed(0)}K` : `${Math.round(x)}`);
    const pct = x => `${(100 * x).toFixed(0)}%`;
    const crossed = cs.crossed[k], wicks = cs.wicks[k], bodies = cs.bodies[k], nCross = wicks + bodies;
    if (mode === 'vol') return { score: crossed, label: fmt(crossed) };
    if (mode === 'volfrac') {
      const total = this._cumVol[to] - this._cumVol[a];
      if (!(total > 0) || to - a < Math.max(1, Math.min(MAXVOL_FRAC_MIN_SPAN, to - from))) return null;
      return { score: crossed / total, label: pct(crossed / total) };
    }
    if (mode === 'wick') return nCross > 0 ? { score: wicks - bodies, label: `${wicks}w/${bodies}b` } : null;
    if (mode === 'liq') return { score: cs.liq[k], label: `${fmt(cs.liq[k])} liq` };
    if (mode === 'liqfrac') {
      const total = cs.cumL[to - from] - cs.cumL[k];
      if (!(total > 0) || to - a < Math.max(1, Math.min(MAXVOL_FRAC_MIN_SPAN, to - from))) return null;
      return { score: cs.liq[k] / total, label: `${pct(cs.liq[k] / total)} liq` };
    }
    return nCross >= MAXWICK_FRAC_MIN_CROSS ? { score: wicks / nCross, label: `${pct(wicks / nCross)} (${wicks}/${nCross})` } : null;
  }

  /** Rank a 'rank' fan's drawn lines under its mode (see FAN_RANK_*) at end
   * bar toIdx: styles for every line, plus fan.top — the top FAN_RANK_TOP
   * with rank, label and color. Tallies cached per end bar. */
  _rankFan(fan, toIdx = fan._toIdx) {
    if (toIdx == null) {
      const n = this._lastN;
      toIdx = fan.fixedEnd != null ? Math.min(fan.fixedEnd, n) : n;
    }
    const key = `${toIdx}:${fan.colorMode}:${fan.srView ? 1 : 0}`;
    if (fan._rankKey === key) return;
    fan._rankKey = key;
    const avg = fan.colorMode.startsWith('avg_'), mode = avg ? fan.colorMode.slice(4) : fan.colorMode;
    fan._csBy ??= {};
    const ck = avg ? 'avg' : 'plain';
    if (fan._csBy[ck]?.to !== toIdx) fan._csBy[ck] = toIdx > fan.lo ? this._crossScores(fan.lo, toIdx, avg) : null;
    const cs = fan._csBy[ck];
    // Support / resistance view: each line's side from its wick direction
    // (see FAN_HIT_PAD), null where neither dominates.
    const sideAt = fan.srView && cs ? a => {
      const k = a - cs.from, low = cs.lowW[k], up = cs.wicks[k] - low;
      return low > up ? 'sup' : up > low ? 'res' : null;
    } : null;
    const scored = fan.anchors.map((a, i) => {
      const s = cs && a <= toIdx ? this._crossScore(cs, a, mode) : null;
      const side = sideAt && a < toIdx ? sideAt(a) : undefined;
      // srView: a line on neither side stays grey context.
      const rgb = sideAt && !side ? FAN_RANK_GREY.join(',') : FAN_RANK_RGB[side ?? mode];
      return { i, a, score: s ? s.score : -Infinity, label: s ? (avg ? `avg ${s.label}` : s.label) : '',
               side, rgb, hue: rgb.split(',').map(Number) };
    });
    const live = scored.filter(x => x.a <= toIdx);
    // Percentile rank: share of the fan's lines scoring strictly lower.
    const sorted = live.map(x => x.score).sort((p, q) => p - q);
    const below = sc => { let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < sc) lo = m + 1; else hi = m; } return lo; };
    const denom = Math.max(1, sorted.length - 1);
    // Top N: highest score first, earlier anchor on a tie; unscorable never.
    // Neighbouring candles draw near-identical lines, so each pick must be
    // FAN_RANK_SEP_MIN bars / FAN_RANK_SEP_FRAC of the span from the ones
    // before it — the top lines are distinct levels, not one cluster.
    const sep = Math.max(FAN_RANK_SEP_MIN, Math.round(FAN_RANK_SEP_FRAC * (toIdx - fan.lo)));
    const pickTop = pool => {
      const out = [];
      for (const x of pool.sort((p, q) => q.score - p.score || p.a - q.a)) {
        if (out.length >= FAN_RANK_TOP) break;
        if (out.every(t => Math.abs(t.a - x.a) >= sep)) out.push(x);
      }
      return out;
    };
    // The support / resistance view: a top list per side.
    const tops = sideAt
        ? ['sup', 'res'].map(side => pickTop(live.filter(x => x.side === side && x.score > -Infinity)))
        : [pickTop(live.filter(x => x.score > -Infinity))];
    const topRank = new Map();
    for (const t of tops) t.forEach((x, r) => topRank.set(x.i, r + 1));
    fan.top = tops.flatMap(t => t.map((x, r) => ({ idx: x.a, rank: r + 1, label: x.label, side: x.side, color: `rgba(${x.rgb},1)` })));
    fan.styles = scored.map(x => {
      const r = topRank.get(x.i);
      if (r) {
        // Wick lines (off-white / grey) top out lower — at full opacity they glare.
        const cap = !sideAt && (mode === 'wick' || mode === 'wickfrac') ? FAN_RANK_WICK_ALPHA : 1;
        const alpha = (cap * (1 - 0.25 * (r - 1) / Math.max(1, FAN_RANK_TOP - 1))).toFixed(2);
        const width = r === 1 ? 3 : 2;
        const color = `rgba(${x.rgb},${alpha})`;
        return { visible: true, color, width, order: 100 - r, key: color + '|w' + width };
      }
      const t = x.score === -Infinity ? 0 : below(x.score) / denom;
      const lvl = Math.round(t * t * FAN_RANK_LEVELS) / FAN_RANK_LEVELS;
      const c = FAN_RANK_GREY.map((g, k) => Math.round(g + (x.hue[k] - g) * lvl));
      const alpha = (FAN_RANK_ALPHA_MIN + (FAN_RANK_ALPHA_MID - FAN_RANK_ALPHA_MIN) * lvl).toFixed(3);
      const color = `rgba(${c.join(',')},${alpha})`;
      return { visible: true, color, width: 1, order: lvl, key: color + '|w1' };
    });
  }

  /** Average aVWAP anchored at a, at bar i (mean of the aVWAPs anchored at a … i), or null. O(i − a). */
  _avgVwapAt(a, i) {
    let sum = 0, cnt = 0;
    for (let c = a; c <= i; c++) { const v = this._vwapAt(c, i); if (v != null) { sum += v; cnt++; } }
    return cnt ? sum / cnt : null;
  }




  /**
   * Shared creation body for toggleManualAnchor and createRangedManualAnchor
   * — a plain tap passes fixedEnd=null (grows to "now" on every reveal); a
   * ranged creation passes fixedEnd=toIdx (stays put at that range forever).
   */
  _createManualAnchor(anchorIdx, toIdx, withStdev, withProfile, fixedEnd) {
    // '<' draws the Volume Profile alone; 'M' the aVWAP set alone — its
    // aVWAP, other-side aVWAP and average aVWAP, coded by the range's
    // profile (not drawn) and drawn by ProfileLinePrimitive. Either way the
    // anchor's own series stays transparent.
    const avgOnly = withProfile === 'avg';
    const lines = withProfile === 'lines', vpOnly = !!withProfile && !lines && !avgOnly;   // '<' or Ctrl+, (heatmap)
    const vwap = avgOnly ? this._series(C_AVG_ANCHOR, AVG_ANCHOR_WIDTH, 0)
      : this._series(withProfile ? 'rgba(0,0,0,0)' : C_MANUAL, 2, 0);

    const bands = [];

    let profile = null;
    if (vpOnly) {
      const payload = this._vpPayload(anchorIdx, toIdx);
      if (payload) {
        profile = this._chart.addCustomSeries(new VolumeProfileSeries(), {
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const startTime = (this._bars[anchorIdx].Date || this._bars[anchorIdx].date || '').slice(0, 10);
        const endTime   = (this._bars[toIdx].Date     || this._bars[toIdx].date     || '').slice(0, 10);
        profile.setData([{ time: startTime, ...payload }, { time: endTime, ...payload }]);
      }
    }

    // otherSide: {} means "wanted, not yet created" (its line is created
    // lazily on the first render, once we know whether it's a high or low
    // and can pick its color) — see _renderManualEntry.
    const id = `m${++this._manualSeq}`;
    this._manualSeries[id] = {
      anchorIdx, kind: DynamicVWAPEngine._manualKind(withStdev, withProfile),
      vwap, bands, profile, fixedEnd, vpMode: VP_MODE_NORMAL, lines, heat: withProfile === 'heat', avgOnly,
      otherSide: lines ? {} : null,
    };
    this._manualOrder.push(id);
    const entry = this._manualSeries[id];
    if (DynamicVWAPEngine._hasLineStyles(entry)) {
      entry.baseColor = savedBaseColor();
      vwap.applyOptions({ color: this._lineSeriesColor(entry) });
    }
    if (withStdev) this._addStdevBands(this._manualSeries[id]);
    else this._renderManualEntry(anchorIdx, this._manualSeries[id]);
    return this._manualSeries[id];
  }

  /** Whether entry is a '.' / Shift+. line anchor (it has line styles). */
  static _hasLineStyles(entry) {
    return entry.kind === 'plain' || entry.kind === 'stdev' || entry.kind === 'avg';
  }

  /** The color a '.' / Shift+. anchor's own series takes: transparent while
   * the fan shape hides the line or LineStylePrimitive draws it. */
  _lineSeriesColor(entry) {
    if (entry.pairRgb) return entry.profile ? 'rgba(0,0,0,0)' : `rgba(${entry.pairRgb},0.9)`;   // a pair's half (see _showPair)
    if (entry.shape || (entry.lineStyle ?? 'plain') !== 'plain') return 'rgba(0,0,0,0)';
    const base = LINE_BASE[entry.baseColor ?? 0];
    if (base) return `rgba(${base.rgb},${base.line})`;
    return entry.avgOnly ? C_AVG_ANCHOR : C_MANUAL;
  }

  /** A '.' / Shift+. anchor's ±k σ band color, in its base color. */
  _bandColor(entry, k) {
    const base = LINE_BASE[entry.baseColor ?? 0];
    const rgb = base?.rgb ?? (entry.avgOnly ? C_AVG_STDEV_RGB : C_MANUAL_STDEV_RGB);
    const ks = MANUAL_STDEV_MULTIPLES;
    const alpha = this._manualStdevAlpha(k, Math.min(...ks), Math.max(...ks)) * (base ? base.line / LINE_ALPHA : 1);
    return `rgba(${rgb},${alpha.toFixed(3)})`;
  }

  /** A click at chart-local (x, y) on a '.' / Shift+. anchor candle: the
   * anchor's next base color (see LINE_BASE); the newest anchor's if
   * several share the candle. True if one was hit. */
  cycleAnchorColorAt(x, y) {
    const ts = this._chart.timeScale(), half = Math.max(ANCHOR_CLICK_PAD, ts.options().barSpacing / 2);
    for (const id of [...this._manualOrder].reverse()) {
      const entry = typeof id === 'string' ? this._manualSeries[id] : null;
      if (!entry || !DynamicVWAPEngine._hasLineStyles(entry) || entry.anchorIdx > this._lastN) continue;
      const cx = ts.logicalToCoordinate(entry.anchorIdx);
      const yHi = entry.vwap.priceToCoordinate(this._highs[entry.anchorIdx]), yLo = entry.vwap.priceToCoordinate(this._lows[entry.anchorIdx]);
      if (cx == null || yHi == null || yLo == null || Math.abs(x - cx) > half) continue;
      if (y < yHi - ANCHOR_CLICK_PAD || y > yLo + ANCHOR_CLICK_PAD) continue;
      entry.baseColor = ((entry.baseColor ?? 0) + 1) % LINE_BASE.length;
      try { localStorage.setItem(LINE_BASE_KEY, String(entry.baseColor)); } catch {}
      entry.vwap.applyOptions({ color: this._lineSeriesColor(entry) });
      for (const b of entry.bands) {
        const color = this._bandColor(entry, b.k);
        b.upper.applyOptions({ color });
        b.lower.applyOptions({ color });
      }
      return true;
    }
    // Alt+. fans: their first candle.
    for (const fan of [...this._manualFans].reverse()) {
      if (fan.kind !== 'sig' || fan.lo > this._lastN) continue;
      const cx = ts.logicalToCoordinate(fan.lo);
      const yHi = fan.carrier.priceToCoordinate(this._highs[fan.lo]), yLo = fan.carrier.priceToCoordinate(this._lows[fan.lo]);
      if (cx == null || yHi == null || yLo == null || Math.abs(x - cx) > half) continue;
      if (y < yHi - ANCHOR_CLICK_PAD || y > yLo + ANCHOR_CLICK_PAD) continue;
      fan.baseColor = ((fan.baseColor ?? 0) + 1) % LINE_BASE.length;
      try { localStorage.setItem(LINE_BASE_KEY, String(fan.baseColor)); } catch {}
      this._applyFanColors(fan);
      return true;
    }
    return false;
  }

  /** Click on the line: its next style (see LINE_STYLES). */
  _nextLineStyle(entry) {
    const k = LINE_STYLES.indexOf(entry.lineStyle ?? 'plain');
    entry.lineStyle = LINE_STYLES[(k + 1) % LINE_STYLES.length];
    if (!entry.linePrim) {
      entry.linePrim = new LineStylePrimitive(entry);
      entry.vwap.attachPrimitive(entry.linePrim);
    }
    entry.vwap.applyOptions({ color: this._lineSeriesColor(entry) });
    this._renderManualEntry(entry.anchorIdx, entry);
  }

  /** The line's value at bar i (the average aVWAP's for Shift+.). */
  _lineValue(entry, i) {
    if (entry.avgOnly) return entry._avg?.[i] ?? NaN;
    return this._vwapAt(entry.anchorIdx, i) ?? NaN;
  }

  /** Distance in px from (x, y) to the '.' / Shift+. line, Infinity if none is near. */
  _lineDistance(entry, x, y) {
    const ts = this._chart.timeScale(), at = ts.coordinateToLogical(x);
    if (at == null) return Infinity;
    const toIdx = entry.fixedEnd != null ? Math.min(entry.fixedEnd, this._lastN) : this._lastN;
    let best = Infinity, p = null;
    for (let i = Math.max(entry.anchorIdx, Math.floor(at) - 2); i <= Math.min(toIdx, Math.ceil(at) + 2); i++) {
      const v = this._lineValue(entry, i), px = ts.logicalToCoordinate(i);
      const py = Number.isNaN(v) || px == null ? null : entry.vwap.priceToCoordinate(v);
      if (py == null) { p = null; continue; }
      if (p) {
        const dx = px - p.x, dy = py - p.y, len2 = dx * dx + dy * dy;
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - p.x) * dx + (y - p.y) * dy) / len2)) : 0;
        best = Math.min(best, Math.hypot(x - p.x - t * dx, y - p.y - t * dy));
      }
      p = { x: px, y: py };
    }
    return best;
  }

  /** The volume line style's per-bar inputs over the whole series (see
   * LINE_STYLES), each from that bar and the ones before it; memoized per
   * load. level: the broad volume level against its average (1 = average);
   * spike: the bar's volume in σ of log volume above the bars before it. */
  volumePulse() {
    if (this._pulse?.bars === this._bars) return this._pulse;
    const N = this._bars.length, level = new Float64Array(N).fill(1), spike = new Float64Array(N);
    const k = 2 / (LINE_VOL_EMA + 1);
    let ema = null;
    for (let i = 0; i < N; i++) {
      const v = this._volumes[i] || 0;
      ema = ema == null ? v : ema + k * (v - ema);
      const a = Math.max(0, i - LINE_VOL_BASE + 1);
      const base = (this._cumVol[i] - (a > 0 ? this._cumVol[a - 1] : 0)) / (i - a + 1);
      if (base > 0) level[i] = ema / base;
      let n = 0, sum = 0, sum2 = 0;
      for (let q = Math.max(0, i - LINE_SPIKE_WINDOW); q < i; q++) {
        if (!(this._volumes[q] > 0)) continue;
        const l = Math.log(this._volumes[q]);
        n++; sum += l; sum2 += l * l;
      }
      if (n < 5 || !(v > 0)) continue;
      const sd = Math.sqrt(Math.max(0, sum2 / n - (sum / n) ** 2));
      if (sd > 0) spike[i] = (Math.log(v) - sum / n) / sd;
    }
    return (this._pulse = { bars: this._bars, level, spike });
  }

  /** Per-bar value and { color, width } of a styled line over
   * [anchorIdx, toIdx] (see LINE_STYLES), or null in the plain style. */
  _lineStyleData(entry, toIdx) {
    const mode = entry.lineStyle ?? 'plain', from = entry.anchorIdx;
    if (mode === 'plain' || toIdx < from) return null;
    const len = toIdx - from + 1, value = new Float64Array(len), style = new Array(len);
    const atr = this._getAtr(14), round = u => Math.round(u * LINE_LEVELS) / LINE_LEVELS;
    const mix = (a, b, t) => a.map((q, k) => Math.round(q + (b[k] - q) * t)).join(',');
    // Grey at 0, shading to pos / neg at +1 / −1.
    const twoWay = (u, pos, neg, alpha = LINE_ALPHA) => ({
      color: `rgba(${mix(C_SLOPE_FLAT, u >= 0 ? pos : neg, round(Math.min(1, Math.abs(u))))},${alpha})`, width: LINE_WIDTH });
    const pulse = mode === 'volume' ? this.volumePulse() : null;
    // Running sums over a window of bars: reaction's bounces and cuts.
    const side = new Int8Array(len), bounce = new Uint8Array(len), cut = new Uint8Array(len);
    let nB = 0, nC = 0, lastSide = 0;
    for (let j = 0; j < len; j++) {
      const i = from + j, m = value[j] = this._lineValue(entry, i);
      let touched = false;
      if (!Number.isNaN(m)) {
        side[j] = Math.sign(this._closes[i] - m);
        touched = this._lows[i] <= m && this._highs[i] >= m;
        if (j > 0 && lastSide && side[j]) {
          if (side[j] !== lastSide) cut[j] = 1;        // gaps across it count too
          else if (touched) bounce[j] = 1;
        }
        if (side[j]) lastSide = side[j];
      }
      nB += bounce[j]; nC += cut[j];
      if (j >= LINE_REACT_WINDOW) { nB -= bounce[j - LINE_REACT_WINDOW]; nC -= cut[j - LINE_REACT_WINDOW]; }
      if (mode === 'slope') {
        const w = Math.min(LINE_SLOPE_WINDOW, j);
        const u = w > 0 && atr[i] > 0 ? (m - value[j - w]) / w / atr[i] / LINE_SLOPE_SCALE : 0;
        style[j] = twoWay(Number.isFinite(u) ? u : 0, C_SLOPE_UP, C_SLOPE_DOWN);
      } else if (mode === 'reaction') {
        const n = nB + nC, t = Math.min(1, n / LINE_REACT_FULL);
        style[j] = twoWay(n ? (nB - nC) / n : 0, [255, 255, 255], ORANGE_RGB,
          (LINE_ALPHA_MIN + (LINE_ALPHA - LINE_ALPHA_MIN) * t).toFixed(3));
      } else {
        const { level, spike } = pulse;
        const w = pulseLevel(level[i]);
        style[j] = { color: pulseSpikeColor(spike[i]),
          width: LINE_VOL_WIDTH[0] + Math.round(w * 2 * (LINE_VOL_WIDTH[1] - LINE_VOL_WIDTH[0])) / 2 };
      }
    }
    return { from, to: toIdx, value, style };
  }

  /** Give a manual anchor its dashed ±MANUAL_STDEV_MULTIPLES σ bands (the
   * second '.' over it) — it becomes a 'stdev' anchor, the σ candle mode's
   * preferred reference. On an average aVWAP (second Shift+.), the bands of
   * the average (see C_AVG_STDEV_RGB). */
  _addStdevBands(entry) {
    for (const k of MANUAL_STDEV_MULTIPLES) {
      const color = this._bandColor(entry, k);
      entry.bands.push({ k, upper: this._series(color, 1, 2), lower: this._series(color, 1, 2) });
    }
    if (entry.kind === 'plain') entry.kind = 'stdev';   // an average aVWAP stays 'avg' (Shift+. finds it)
    this._renderManualEntry(entry.anchorIdx, entry);
  }

  /** Third '.' / Shift+.: drop the stdev bands, draw the fan shape colored
   * by σ zone instead (see FAN_SIGMA_ZONE_*), cloud only — the aVWAP /
   * average line goes transparent (its series keeps its data, which
   * FanShapePrimitive is attached to and the σ coloring reads). */
  _showFanShape(entry) {
    for (const b of entry.bands) {
      try { this._chart.removeSeries(b.upper); } catch (_) {}
      try { this._chart.removeSeries(b.lower); } catch (_) {}
    }
    entry.bands = [];
    entry.shape = true;
    entry.vwap.applyOptions({ color: this._lineSeriesColor(entry) });
    entry.shapePrim = new FanShapePrimitive(entry);
    entry.vwap.attachPrimitive(entry.shapePrim);
    this._renderManualEntry(entry.anchorIdx, entry);
  }

  /** Fourth '.' / Shift+.: the σ-space volume profile in place of the fan
   * cloud (see SIGPROF_*); the line shows again (hidden in the fan cloud),
   * as the centerline its bands are measured from. */
  /** The high / low pair step (last before removal) of a '<' / Ctrl+, profile
   * or a '.' / Shift+. σ-space profile: the anchor's own drawing gives way to
   * two of the same kind, from the highest-high candle (red, PAIR_RGB.hi)
   * and the lowest-low candle (teal, PAIR_RGB.lo) between the anchor and the
   * current bar — re-anchored as replay makes new extremes (_renderPair).
   * The '<' / Ctrl+, pair draws the normal volume profile, the σ-space pair
   * the volume step. The two are the anchor's own (pairKids, not in
   * _manualOrder): removed with it, not clickable on their own. */
  _showPair(entry) {
    entry.pair = true;
    entry.pairKids = {};
    const sigma = !!entry.sigProf;
    for (const side of ['hi', 'lo']) {
      const kid = this._createManualAnchor(entry.anchorIdx, this._lastN, false,
        sigma ? (entry.avgOnly ? 'avg' : false) : (entry.heat ? 'heat' : 'vp'), entry.fixedEnd);
      // Unregistered: drawn through the parent only.
      const id = Object.keys(this._manualSeries).find(k => this._manualSeries[k] === kid);
      delete this._manualSeries[id];
      this._manualOrder.splice(this._manualOrder.indexOf(id), 1);
      kid.pairRgb = PAIR_RGB[side];
      kid.pairSide = side;
      if (sigma) {
        this._showSigmaProfile(kid);
      }
      kid.vwap.applyOptions({ color: this._lineSeriesColor(kid) });
      entry.pairKids[side] = kid;
    }
    // The anchor's own drawing, hidden while the pair stands in for it.
    entry.vwap.setData([]);
    if (entry.profile) entry.profile.setData([]);
    for (const b of entry.bands) { b.upper.setData([]); b.lower.setData([]); }
    if (entry.sigPrim) { entry._sigProf = null; entry.sigPrim.update(); }
    if (entry.linePrim) { entry._line = null; entry.linePrim.update(); }
    entry._vpHit = null;
    this._renderPair(entry);
  }

  /** Alt+, over a candle: a '<' volume profile's high / low pair (see
   * _showPair) there, then the next press over it steps both halves through
   * the profile's modes — normal → LVN → both → wick map → rejection vs
   * acceptance → liquidity → liquidity vs volume — and past the last removes
   * it. Returns true when made or stepped, false once removed. */
  cyclePairAt(anchorIdx, toIdx) {
    let found = null;
    for (const id of this._manualOrder) {
      const e = typeof id === 'string' ? this._manualSeries[id] : null;
      if (e?.altPair != null && Math.abs(e.anchorIdx - anchorIdx) <= 2) found = e;
    }
    if (!found) {
      const e = this._createManualAnchor(anchorIdx, toIdx, false, 'vp', null);
      e.altPair = 0;
      e.pairMode = VP_MODE_NORMAL;
      this._showPair(e);
      return true;
    }
    let next = found.pairMode + 1;
    if (next === VP_MODE_CONNECT) next++;   // lines only — not a profile
    if (next >= VP_MODE_COUNT) { this._dropManualEntry(found); return false; }
    found.pairMode = next;
    this._renderPair(found);
    return true;
  }

  /** Bring a pair's two profiles to the current bar, each re-anchored at the
   * extreme (highest high / lowest low) of [anchor, end]. */
  _renderPair(entry) {
    const n = this._lastN, toIdx = entry.fixedEnd != null ? Math.min(entry.fixedEnd, n) : n;
    let hi = entry.anchorIdx, lo = entry.anchorIdx;
    for (let i = entry.anchorIdx + 1; i <= toIdx; i++) {
      if (this._highs[i] > this._highs[hi]) hi = i;
      if (this._lows[i] < this._lows[lo]) lo = i;
    }
    entry.pairAnchors = { hi, lo };   // for checks
    for (const [side, a] of [['hi', hi], ['lo', lo]]) {
      const kid = entry.pairKids?.[side];
      if (!kid) continue;
      kid.anchorIdx = a;
      kid.fixedEnd = entry.fixedEnd;
      if (kid.profile) kid.vpMode = entry.pairMode ?? VP_MODE_NORMAL;   // Alt+, steps the mode (see cyclePairAt)
      if (entry.anchorIdx > n) { kid.vwap.setData([]); kid.profile?.setData([]); if (kid.sigPrim) { kid._sigProf = null; kid.sigPrim.update(); } continue; }
      this._renderManualEntry(a, kid);
    }
  }

  _showSigmaProfile(entry) {
    if (entry.shapePrim) { try { entry.vwap.detachPrimitive(entry.shapePrim); } catch (_) {} }
    entry.shapePrim = null;
    entry.shape = false;
    entry.sigProf = true;
    entry.sigMode = 'vol';
    entry.sigView = 0;
    entry.vwap.applyOptions({ color: this._lineSeriesColor(entry) });
    entry.sigPrim = new SigmaProfilePrimitive(entry, this);
    entry.vwap.attachPrimitive(entry.sigPrim);
    this._renderManualEntry(entry.anchorIdx, entry);
  }

  /** A click at chart-local (x, y) on a σ-space profile or a '<' / Ctrl+,
   * profile: picks one (see PROFILE_CLICK_LINE_PX) and cycles its click view
   * (σ-space steps, see sigView), toggles its value area ('<' / Ctrl+,
   * normal) or its indigo levels (Ctrl+, both). With shift, any mode / step
   * and toggles its developing view instead (see SigmaProfilePrimitive).
   * Also picks a '.' / Shift+. line outside its σ-space steps, stepping its
   * style (see LINE_STYLES).
   * True if one was hit. */
  toggleProfileAt(x, y, shift = false) {
    const ts = this._chart.timeScale(), P = PROFILE_CLICK_PAD;
    const hits = [];   // { entry, lineDist, strength, order }
    this._manualOrder.forEach((id, order) => {
      const entry = typeof id === 'string' ? this._manualSeries[id] : null;
      if (!entry) return;
      if (entry.sigPrim) {
        // Every step but liquidity vs volume cycles its click views (see sigView).
        const h = shift || entry.sigMode !== 'liq' ? entry.sigPrim.probe(x, y) : null;
        if (h) hits.push({ entry, order, ...h });
        return;
      }
      // A '.' / Shift+. line, outside its σ-space steps: a click steps its style.
      if (DynamicVWAPEngine._hasLineStyles(entry)) {
        if (shift || entry.shape) return;
        const lineDist = this._lineDistance(entry, x, y);
        if (lineDist <= PROFILE_CLICK_LINE_PX) hits.push({ entry, order, lineDist, strength: 0, line: true });
        return;
      }
      if (shift) {
        // Any '<' / Ctrl+, profile: inside its span and price range.
        const sp = entry.profile ? entry._vpSpan : null;
        if (!sp) return;
        const sx0 = ts.logicalToCoordinate(sp.from), sx1 = ts.logicalToCoordinate(sp.to) ?? ts.width();
        const price = entry.profile.coordinateToPrice(y);
        if (sx0 == null || x < sx0 - P || x > sx1 + P || price == null) return;
        const k = Math.floor((price - sp.lo) / sp.bs);
        if (k < 0 || k >= sp.bins.length) return;
        hits.push({ entry, order, lineDist: Infinity, strength: Math.max(1e-3, sp.bins[k] / sp.max * MANUAL_HEAT_OPACITY) });
        return;
      }
      const b = entry._vpHit;
      if (!b || !entry.profile || (entry.vpMode !== VP_MODE_NORMAL && !b.both)) return;
      const x0 = ts.logicalToCoordinate(b.from);
      if (x0 == null || x < x0 - P) return;
      const x1 = ts.logicalToCoordinate(b.to) ?? ts.width();
      if (x > x1 + P) return;
      // The POC line, where drawn: '<' normal, and a 'both' heatmap clicked to orange only.
      const pocDrawn = b.poc != null && (entry.heat ? b.both && entry.lvnHidden : !b.both);
      const yPoc = pocDrawn ? entry.profile.priceToCoordinate(b.poc) : null;
      let lineDist = yPoc == null ? Infinity : Math.abs(y - yPoc);
      // Lines only (third '<' view): the value-area lines count as well, and
      // the hidden bars don't.
      const linesOnly = !entry.heat && entry.vaView === 2;
      if (linesOnly) for (const p of [b.lo + b.vaLo * b.bs, b.lo + (b.vaHi + 1) * b.bs]) {
        const yl = entry.profile.priceToCoordinate(p);
        if (yl != null) lineDist = Math.min(lineDist, Math.abs(y - yl));
      }
      // On a value-area level: a heatmap band (its drawn opacity), or inside
      // a '<' bar's drawn length (volume share × the max width).
      const price = entry.profile.coordinateToPrice(y);
      let strength = 0;
      if (price != null) {
        const k = Math.floor((price - b.lo) / b.bs);
        if (b.both) {
          // 'both' heatmap: the band's drawn opacity — orange above half the
          // POC's volume, indigo below (unless hidden).
          const t = k >= 0 && k < b.bins.length ? b.bins[k] / b.max : NaN;
          if (t >= 0.5 || (t < 0.5 && !entry.lvnHidden)) strength = Math.abs(t - 0.5) * 2 * MANUAL_HEAT_OPACITY;
        } else if (!linesOnly && k >= b.vaLo && k <= b.vaHi) {
          if (entry.heat || entry.vpDev) strength = b.bins[k] / b.max * MANUAL_HEAT_OPACITY;
          else if (x <= x0 + b.bins[k] / b.max * MANUAL_VP_HIT_WIDTH * (x1 - x0) + P) strength = MANUAL_VP_FILL_OPACITY;
        }
      }
      if (lineDist <= PROFILE_CLICK_LINE_PX || strength > 0) hits.push({ entry, order, lineDist, strength });
    });
    const onLine = hits.filter(h => h.lineDist <= PROFILE_CLICK_LINE_PX);
    const pick = onLine.length
      ? onLine.reduce((p, q) => (q.lineDist < p.lineDist || (q.lineDist === p.lineDist && q.order > p.order) ? q : p))
      : hits.filter(h => h.strength > 0).reduce((p, q) => (!p || q.strength > p.strength || (q.strength === p.strength && q.order > p.order) ? q : p), null);
    if (!pick) return false;
    const entry = pick.entry;
    if (shift) {
      if (entry.sigPrim) { entry.sigDev = !entry.sigDev; entry.sigPrim.update(); }
      else { entry.vpDev = !entry.vpDev; this._renderManualEntry(entry.anchorIdx, entry); }
      return true;
    }
    if (pick.line) {
      this._nextLineStyle(entry);
    } else if (entry.sigPrim) {
      entry.sigView = ((entry.sigView ?? 0) + 1) % ({ diff: 4 }[entry.sigMode] ?? 3);
      entry.sigPrim.update();
    } else if (entry._vpHit?.both) {
      entry.lvnHidden = !entry.lvnHidden;
      this._renderManualEntry(entry.anchorIdx, entry);
    } else if (entry.heat) {
      entry.vaShown = !entry.vaShown;
      this._renderManualEntry(entry.anchorIdx, entry);
    } else {
      // '<' normal: profile → + value area → value area and POC lines only
      // (histogram dropped) → profile.
      entry.vaView = ((entry.vaView ?? 0) + 1) % 3;
      entry.vaShown = entry.vaView > 0;
      this._renderManualEntry(entry.anchorIdx, entry);
    }
    return true;
  }

  /** Every '.' / Shift+. anchor's (and Alt+. / Ctrl+. fan's first candle) bar index, at any step of its cycle, and the
   * color its candle is drawn in (see chart.js reveal): its base color, or null
   * for the default yellow. The newest anchor's where several share a candle. */
  dotAnchors() {
    const out = new Map();
    for (const id of this._manualOrder) {
      const e = typeof id === 'string' ? this._manualSeries[id] : null;
      if (!e || !DynamicVWAPEngine._hasLineStyles(e)) continue;
      const base = LINE_BASE[e.baseColor ?? 0];
      out.set(e.anchorIdx, base ? `rgba(${base.rgb},${base.candle})` : null);
    }
    // Alt+. and Ctrl+. fans: their first candle, likewise.
    for (const f of this._manualFans) {
      if (f.kind !== 'sig' && f.kind !== 'rank') continue;
      const base = LINE_BASE[f.baseColor ?? 0];
      out.set(f.lo, base ? `rgba(${base.rgb},${base.candle})` : null);
    }
    return out;
  }

  /** Fifth to seventh '.' / Shift+.: step the σ-space profile vol → liquidity
   * vs volume → wick map → rejection vs acceptance. False past the last. */
  _nextSigmaMode(entry) {
    const next = { vol: 'liq', liq: 'wick', wick: 'diff' }[entry.sigMode];
    if (!next) return false;
    entry.sigMode = next;
    entry.sigView = 0;
    this._renderManualEntry(entry.anchorIdx, entry);
    return true;
  }

  /** The developing view's row for bar i (see SigmaProfilePrimitive): the
   * step's σ-space profile of [anchorIdx, i], cached per step and data. */
  _sigmaRow(entry, i) {
    if (i < entry.anchorIdx) return null;
    if (entry._sigRowsKey !== entry.sigMode || entry._sigRowsBars !== this._bars) {
      entry._sigRows = new Map(); entry._sigRowsKey = entry.sigMode; entry._sigRowsBars = this._bars;
    }
    let sp = entry._sigRows.get(i);
    if (sp === undefined) { sp = this._sigmaProfile(entry, entry.anchorIdx, i); entry._sigRows.set(i, sp); }
    return sp;
  }

  /** Bar i's line mean and σ for the σ-space profile, σ floored at
   * SIGPROF_SD_FLOOR_ATR × ATR: [m, d], or null where there's none. */
  _sigmaAt(sg, atr, i) {
    const m = sg.mean(i);
    let d = sg.sd(i);
    if (Number.isNaN(m) || Number.isNaN(d)) return null;
    if (!Number.isNaN(atr[i])) d = Math.max(d, SIGPROF_SD_FLOOR_ATR * atr[i]);
    return d > 0 ? [m, d] : null;
  }

  /** Add bar i's volume, split by the share of its range each part covers,
   * to σ bins around line mean m / σ d: both wicks to wickW, the upper one
   * also to upW (optional), the body to bodyW. */
  _addSigmaWick(i, m, d, wickW, bodyW, upW) {
    const v = this._volumes[i], h = this._highs[i], l = this._lows[i], r = h - l;
    if (!(v > 0) || !(r > 0)) return;
    const top = Math.max(this._opens[i], this._closes[i]), bot = Math.min(this._opens[i], this._closes[i]);
    addSigmaZ(wickW, (top - m) / d, (h - m) / d, v * (h - top) / r);
    if (upW) addSigmaZ(upW, (top - m) / d, (h - m) / d, v * (h - top) / r);
    addSigmaZ(wickW, (l - m) / d, (bot - m) / d, v * (bot - l) / r);
    addSigmaZ(bodyW, (bot - m) / d, (top - m) / d, v * (top - bot) / r);
  }

  /** The rejection vs acceptance step's developing view (see
   * DIFF_DEV_*): a DiffRuns over the σ bins up to toIdx — per bin, the bar
   * its current run of same-signed D began (D as the click view reads it:
   * Dloc detrended, else unfiltered, on the profile of [anchorIdx, each
   * bar]) and its wick / body volume bar by bar. Cached per view, end and
   * data. */
  _sigmaDiffStarts(entry, toIdx) {
    const local = (entry.sigView ?? 0) === 3, key = `${local}|${entry.anchorIdx}|${toIdx}`;
    if (entry._sigStartsKey === key && entry._sigStartsBars === this._bars) return entry._sigStarts;
    const nb = Math.round(2 * SIGPROF_Z / SIGPROF_STEP), atr = this._getAtr(SIGPROF_ATR), sg = entry._sigma;
    const wickW = new Float64Array(nb), bodyW = new Float64Array(nb), D = new Float64Array(nb);
    const t0 = entry.anchorIdx + SIGPROF_WARMUP, run = new DiffRuns(nb, t0);
    for (let i = t0; i <= toIdx; i++) {
      const md = this._sigmaAt(sg, atr, i);
      if (this._volumes[i] > 0 && md) {
        this._addSigmaWick(i, md[0], md[1], wickW, bodyW, null);
        let W = 0, V = 0;
        for (let k = 0; k < nb; k++) { W += wickW[k]; V += wickW[k] + bodyW[k]; }
        if (W > 0) {
          for (let k = 0; k < nb; k++) {
            if (!local) { D[k] = wickW[k] / W - (wickW[k] + bodyW[k]) / V; continue; }
            let sw = 0, sv = 0;
            for (let j = Math.max(0, k - SIGDIFF_LOCAL_R); j <= Math.min(nb - 1, k + SIGDIFF_LOCAL_R); j++) { sw += wickW[j]; sv += wickW[j] + bodyW[j]; }
            D[k] = sv > 0 ? (wickW[k] - sw / sv * (wickW[k] + bodyW[k])) / W : 0;
          }
          run.step(D, i);
        }
      }
      run.keep(i, wickW, bodyW);
    }
    entry._sigStartsKey = key; entry._sigStartsBars = this._bars;
    return (entry._sigStarts = run);
  }

  /** The σ-space volume profile of [anchorIdx, toIdx] around entry._sigma
   * (see SIGPROF_*): { bins, zMin, step, max, va } — va the POC bin and the
   * value area's bins, { poc, lo, hi } (null without volume); with
   * sigMode 'liq' also lv ({ D, cls } liquidity vs volume per bin) and max
   * the largest |D|; 'wick' wick (wick weight per bin) and max its largest;
   * 'diff' D (rejection vs acceptance per bin) and max its largest. */
  _sigmaProfile(entry, anchorIdx, toIdx) {
    const nb = Math.round(2 * SIGPROF_Z / SIGPROF_STEP), zMin = -SIGPROF_Z;
    const bins = new Float64Array(nb), atr = this._getAtr(SIGPROF_ATR), sg = entry._sigma;
    const liq = entry.sigMode === 'liq', lNum = new Float64Array(nb), lDen = new Float64Array(nb);
    let lSum = 0, lW = 0;
    // Wick map: upper / lower wicks and body, each in σ on its own.
    const wk = entry.sigMode === 'wick' || entry.sigMode === 'diff';
    const wickW = new Float64Array(nb), bodyW = new Float64Array(nb), upW = new Float64Array(nb);
    for (let i = anchorIdx + SIGPROF_WARMUP; i <= toIdx; i++) {
      const v = this._volumes[i], md = this._sigmaAt(sg, atr, i);
      if (!(v > 0) || !md) continue;
      const [m, d] = md;
      if (wk) this._addSigmaWick(i, m, d, wickW, bodyW, upW);
      let za = (this._lows[i] - m) / d, zb = (this._highs[i] - m) / d;
      // Ranges floored at one bin (dojis), centered — as the price profiles.
      if (zb - za < SIGPROF_STEP) { const c = (za + zb) / 2; za = c - SIGPROF_STEP / 2; zb = c + SIGPROF_STEP / 2; }
      // Liquidity: volume per ATR of range (see LIQ_*), range floored likewise.
      const rng = Math.max(this._highs[i] - this._lows[i], SIGPROF_STEP * d);
      const L = liq ? v / (rng / (Number.isNaN(atr[i]) ? rng : atr[i])) : 0;
      const k0 = Math.max(0, Math.floor((za - zMin) / SIGPROF_STEP)), k1 = Math.min(nb - 1, Math.floor((zb - zMin) / SIGPROF_STEP));
      for (let k = k0; k <= k1; k++) {
        const lo = zMin + k * SIGPROF_STEP, ov = Math.min(lo + SIGPROF_STEP, zb) - Math.max(lo, za);
        if (!(ov > 0)) continue;
        bins[k] += v * ov / (zb - za);
        if (liq) { lNum[k] += L * ov; lDen[k] += ov; lSum += L * ov; lW += ov; }
      }
    }
    let max = 0;
    for (const b of bins) if (b > max) max = b;
    // POC and value area in bins: _vpPocValueArea on bin indices (priceMin 0,
    // binSize 1), so its prices are bin edges.
    const pv = max > 0 ? this._vpPocValueArea(0, 1, bins, MANUAL_VP_VALUE_AREA_PCT) : null;
    const va = pv ? { poc: Math.floor(pv.poc), lo: Math.round(pv.val), hi: Math.round(pv.vah) - 1 } : null;
    if (entry.sigMode === 'wick') {
      let wmax = 0;
      for (const w of wickW) if (w > wmax) wmax = w;
      // Upper-wick share per bin, for the two-color split (see SIGWICK_*).
      const upShare = Array.from(wickW, (w, k) => (w > 0 ? upW[k] / w : 0.5));
      return { bins, zMin, step: SIGPROF_STEP, max: wmax, wick: wickW, upShare, imb: sigWickImbalance(upW, wickW), va };
    }
    if (entry.sigMode === 'diff') {
      // As _rejectionBins: total from the same split, so D sums to 0 before the cut.
      let W = 0, V = 0;
      for (let k = 0; k < nb; k++) { W += wickW[k]; V += wickW[k] + bodyW[k]; }
      const Dall = Array.from(wickW, (w, k) => (W > 0 ? w / W : 0) - (V > 0 ? (w + bodyW[k]) / V : 0));
      const D = filterRejectionArea(Dall.slice());
      let dmax = 0, maxAbs = 0;
      for (const x of D) if (x > dmax) dmax = x;
      for (const x of Dall) if (Math.abs(x) > maxAbs) maxAbs = Math.abs(x);
      // Detrended (see SIGDIFF_LOCAL_R): each bin against its neighbourhood.
      const Dloc = new Array(nb).fill(0);
      let maxAbsLoc = 0;
      if (W > 0) {
        for (let k = 0; k < nb; k++) {
          let sw = 0, sv = 0;
          for (let j = Math.max(0, k - SIGDIFF_LOCAL_R); j <= Math.min(nb - 1, k + SIGDIFF_LOCAL_R); j++) { sw += wickW[j]; sv += wickW[j] + bodyW[j]; }
          if (!(sv > 0)) continue;
          Dloc[k] = (wickW[k] - sw / sv * (wickW[k] + bodyW[k])) / W;
          if (Math.abs(Dloc[k]) > maxAbsLoc) maxAbsLoc = Math.abs(Dloc[k]);
        }
      }
      // Upper-wick share per bin, for the split-by-side view (see "Rejection vs acceptance click views").
      const upShare = Array.from(wickW, (w, k) => (w > 0 ? upW[k] / w : 0.5));
      return { bins, zMin, step: SIGPROF_STEP, max: dmax, D, Dall, maxAbs, Dloc, maxAbsLoc, upShare, va };
    }
    if (!liq) return { bins, zMin, step: SIGPROF_STEP, max, va };
    const mean = lW > 0 ? lSum / lW : 0, prior = LIQ_PRIOR_VISITS * SIGPROF_STEP;
    const L = Array.from(lNum, (x, k) => (lDen[k] > 0 ? (x + prior * mean) / (lDen[k] + prior) : 0));
    const own = Array.from(lDen, x => x / (x + prior));
    const lv = liqVolClassify(Array.from(bins), L, own);
    let lmax = 0;
    for (const x of lv.D) if (Math.abs(x) > lmax) lmax = Math.abs(x);
    return { bins, zMin, step: SIGPROF_STEP, max: lmax, lv, va };
  }

  /**
   * Undo the most recently placed manual anchor (LIFO), one per call.
   * Returns the removed anchor's bar index, or null if there are none left.
   */
  undoManualAnchor() {
    const last = this._manualOrder.pop();
    if (last === undefined) return null;
    if (last?.candle || last?.density || last?.faint) return last;   // chart-level step (Shift+K / Shift+N candle mode, Shift+H profile, a candle click's fading) — chart.js restores it
    if (last?.fan) {                         // a whole fan is one undo step
      this._removeFan(last.fan);
      this._manualFans = this._manualFans.filter(f => f !== last.fan);
      return last.fan.anchors[0];
    }
    const entry = this._manualSeries[last];
    if (entry) this._removeManualEntry(entry);
    delete this._manualSeries[last];
    return entry ? entry.anchorIdx : null;
  }

  /** Bars a centered swing window of size `window` spans before / after its
   * bar — pandas rolling(window, center=True)'s split (peaks_valleys.py), so
   * an even window has one more bar before than after (10 → 5 / 4). */
  static _swingSides(window) {
    const before = Math.floor(window / 2);
    return { before, after: window - 1 - before };
  }

  /** Significance of bar idx: the largest window in FAN_PV_WINDOWS at
   * which it's a peak (kind 'peak') / valley ('valley'), or 0 if it isn't
   * one even at the smallest. Windows are clipped to the data available
   * (bar 0 .. n), so recent swings aren't penalised for having few bars
   * after them yet. */
  _swingSignificance(idx, kind, n) {
    const last = Math.min(n, this._bars.length - 1);
    let sig = 0;
    for (const w of FAN_PV_WINDOWS) {
      const { before, after } = DynamicVWAPEngine._swingSides(w);
      const from = Math.max(0, idx - before), to = Math.min(last, idx + after);
      let ok = true;
      for (let j = from; j <= to && ok; j++) {
        ok = kind === 'peak' ? this._highs[j] <= this._highs[idx] : this._lows[j] >= this._lows[idx];
      }
      if (!ok) break;
      sig = w;
    }
    return sig;
  }

  /**
   * aVWAP fan across [fromIdx, toIdx] — see the FAN_* constants. Lines grow
   * to "now" (fixedEnd null) or stop at fixedEnd (',' then the fan key). One
   * undo step for the whole fan.
   */
  createManualFan(fromIdx, toIdx, fixedEnd = null, kind = 'sig') {
    if (fromIdx == null || toIdx == null) return null;
    const lo = Math.max(0, Math.min(fromIdx, toIdx)), hi = Math.min(this._bars.length - 1, Math.max(fromIdx, toIdx));
    if (hi < lo) return null;
    const n = this._lastN;
    // Classify every candle: peak / valley (whichever survives the larger
    // window if both) with its significance, or in-between.
    let cands = [];
    for (let i = lo; i <= hi; i++) {
      const sp = this._swingSignificance(i, 'peak', n), sv = this._swingSignificance(i, 'valley', n);
      const kind = sp === 0 && sv === 0 ? null : (sp >= sv ? 'peak' : 'valley');
      cands.push({ idx: i, kind, raw: Math.max(sp, sv) });
    }
    // Drawing budget (FAN_POINT_BUDGET): each line costs its length in
    // points, up to the fan's end bar. Over budget → swings first (most
    // significant first), then evenly spaced in-between candles in what's left.
    const endBar = fixedEnd != null ? hi : n;
    const cost = c => Math.max(1, endBar - c.idx + 1);
    const budget = FAN_POINT_BUDGET;
    if (cands.reduce((t, c) => t + cost(c), 0) > budget) {
      let left = budget;
      const keep = [];
      for (const c of cands.filter(c => c.kind).sort((x, y) => y.raw - x.raw)) {
        if (cost(c) > left) continue;
        keep.push(c); left -= cost(c);
      }
      const between = cands.filter(c => !c.kind);
      const avg = between.length ? between.reduce((t, c) => t + cost(c), 0) / between.length : 1;
      const room = Math.min(between.length, Math.floor(left / avg));
      for (let k = 0; k < room; k++) keep.push(between[Math.floor(k * between.length / room)]);
      cands = keep.sort((x, y) => x.idx - y.idx);
    }
    // Significance 0..1: in-between 0; swings on a log scale of the window
    // survived, relative to the fan's own most significant swing.
    const top = Math.max(0, ...cands.map(c => c.raw));
    const base = FAN_PV_WINDOWS[0];
    const sig = cands.map(c => !c.kind ? 0
      : top > base ? Math.log(c.raw / base) / Math.log(top / base) : 1);
    let maxI = -1, minI = -1;
    cands.forEach((c, i) => {
      if (c.kind === 'peak'   && (maxI < 0 || this._highs[c.idx] > this._highs[cands[maxI].idx])) maxI = i;
      if (c.kind === 'valley' && (minI < 0 || this._lows[c.idx]  < this._lows[cands[minI].idx]))  minI = i;
    });
    const fan = {
      kind, fixedEnd, lo, colorMode: kind === 'rank' ? 'vol' : FAN_MODES[0], maxI, minI, sig,
      greyOnly: true,   // 'flat' starts as the plain grey fan; a click adds its special lines
      baseColor: kind === 'sig' ? savedBaseColor() : 0,
      anchors: cands.map(c => c.idx),
      kinds:   cands.map(c => c.kind),
      confirm: cands.map(c => c.idx),
      styles:  [],
      _bounds: null,
    };
    // One invisible carrier series holds the fan's widest line (so the price
    // scale and the primitive's price conversion have real data); the
    // FanPrimitive attached to it draws every line.
    fan.carrier = this._series('rgba(0,0,0,0)', 1, 0);
    fan.carrierAnchor = Math.min(...fan.anchors);
    fan.primitive = new FanPrimitive(this, fan);
    fan.carrier.attachPrimitive(fan.primitive);
    this._applyFanColors(fan);
    this._manualFans.push(fan);
    this._manualOrder.push({ fan });
    this._renderFan(fan);
    return fan;
  }

  /** Line styling for the fan's current mode (see FAN_MODES): amber, or
   * peak red / valley teal with in-between candles grey, opacity and width
   * from significance — except 'flat': every line grey at FAN_FLAT_ALPHA,
   * 1px. In both non-amber modes the min/max aVWAPs (highest peak / lowest
   * valley) are drawn in the Min|Max colors. */
  _applyFanColors(fan) {
    if (fan.kind === 'rank') { this._rankFan(fan); fan.primitive?.update(); return; }
    const redTeal = fan.colorMode !== 'amber';
    fan.styles = fan.anchors.map((_, i) => {
      const sg = fan.sig[i], kind = fan.kinds[i];
      const visible = true;
      // 'flat' clicked to grey only (fan.greyOnly): no min / max colors either.
      if (redTeal && !(fan.colorMode === 'flat' && fan.greyOnly) && (i === fan.maxI || i === fan.minI)) {
        const color = i === fan.maxI ? C_FAN_MAX : C_FAN_MIN;
        return { visible, color, width: FAN_MINMAX_WIDTH, order: 2, key: color + '|w' + FAN_MINMAX_WIDTH };
      }
      const flat = fan.colorMode === 'flat';
      const base = !redTeal ? LINE_BASE[fan.baseColor ?? 0] : null;
      const rgb = base ? base.rgb : !redTeal ? C_MANUAL_RGB
        : flat ? C_FAN_GREY_RGB
        : kind === 'peak' ? C_PEAK_RGB : kind === 'valley' ? C_VALLEY_RGB : C_FAN_GREY_RGB;
      // Opacity quantized to 0.02 steps so lines batch into few strokes.
      const raw = flat ? FAN_FLAT_ALPHA
        : !kind ? FAN_ALPHA_MIN : FAN_ALPHA_SWING_MIN + (FAN_ALPHA_MAX - FAN_ALPHA_SWING_MIN) * sg;
      const alpha = Math.max(0.02, Math.round(raw * (base ? base.line / LINE_ALPHA : 1) * 50) / 50);
      const width = !flat && sg >= FAN_WIDE_MIN ? 2 : 1;
      const color = `rgba(${rgb},${alpha})`;
      return { visible, color, width, order: alpha + width, key: color + '|w' + width };
    });
    fan.primitive?.update();
  }

  /** aVWAP value from anchor a at bar i, or null where there's no volume yet. */
  _vwapAt(a, i) {
    const pvBase  = a > 0 ? this._cumPV[a - 1]  : 0;
    const volBase = a > 0 ? this._cumVol[a - 1] : 0;
    const vol = this._cumVol[i] - volBase;
    return vol > 0 ? (this._cumPV[i] - pvBase) / vol : null;
  }

  /** Bring a fan to the current replay bar: its end bar, the carrier line
   * (the fan's oldest anchor — appended one point per forward step, rebuilt
   * otherwise) and its bounding box (_bounds, extended incrementally on
   * forward steps). Drawing itself is FanPrimitive's. */
  _renderFan(fan) {
    const n = this._lastN;
    const toIdx = fan.fixedEnd != null ? Math.min(fan.fixedEnd, n) : n;
    const shown = i => fan.anchors[i] <= toIdx && fan.confirm[i] <= n;
    const step = fan._n === n - 1 && fan._bounds;
    if (step && toIdx > fan._toIdx) {
      const b = fan._bounds;
      const time = (this._bars[toIdx].Date || this._bars[toIdx].date || '').slice(0, 10);
      const cv = this._vwapAt(fan.carrierAnchor, toIdx);
      if (cv != null) fan.carrier.update({ time, value: cv });
      fan.anchors.forEach((a, i) => {
        if (!shown(i)) return;
        const v = this._vwapAt(a, toIdx);
        if (v == null) return;
        if (v < b.priceLo) b.priceLo = v; if (v > b.priceHi) b.priceHi = v;
        if (a < b.loBar) b.loBar = a;
      });
      b.hiBar = toIdx;
    } else if (!step) {
      fan.carrier.setData(fan.carrierAnchor <= toIdx ? this._vwapLine(fan.carrierAnchor, toIdx) : []);
      let pLo = Infinity, pHi = -Infinity, bLo = Infinity;
      fan.anchors.forEach((a, i) => {
        if (!shown(i)) return;
        const pvBase = a > 0 ? this._cumPV[a - 1] : 0, volBase = a > 0 ? this._cumVol[a - 1] : 0;
        for (let j = a; j <= toIdx; j++) {
          const vol = this._cumVol[j] - volBase;
          if (!(vol > 0)) continue;
          const v = (this._cumPV[j] - pvBase) / vol;
          if (v < pLo) pLo = v; if (v > pHi) pHi = v;
        }
        if (a < bLo) bLo = a;
      });
      fan._bounds = Number.isFinite(pLo) ? { loBar: bLo, hiBar: toIdx, priceLo: pLo, priceHi: pHi } : null;
    }
    if (fan.kind === 'rank') this._rankFan(fan, toIdx);
    fan._n = n; fan._toIdx = toIdx;
    fan.primitive.update();
  }

  _removeFan(fan) {
    try { fan.carrier.detachPrimitive(fan.primitive); } catch (_) {}
    try { this._chart.removeSeries(fan.carrier); } catch (_) {}
  }

  /** The fan of `kind` whose first anchor — or, for a ranged one, its end —
   * is closest to barIdx within `tolerance` bars (newest on a tie), or null. */
  _fanAt(barIdx, kind, tolerance = 2) {
    let best = null, bestDist = Infinity;
    for (const fan of this._manualFans) {
      if (fan.kind !== kind) continue;
      const dist = Math.min(Math.abs(fan.lo - barIdx),
        fan.fixedEnd != null ? Math.abs(fan.fixedEnd - barIdx) : Infinity);
      if (dist <= tolerance && dist <= bestDist) { best = fan; bestDist = dist; }
    }
    return best;
  }

  /** Click at chart-local (x, y) on a 'rank' fan (see FAN_HIT_PAD): toggle
   * its support / resistance view. True if one was hit. */
  toggleFanSrAt(x, y) {
    for (const fan of [...this._manualFans].reverse()) {
      // An Alt+. fan in 'flat': a click adds its special lines (the min / max
      // aVWAPs' colors, the average aVWAP) to the plain grey fan — and drops them again.
      if (fan.kind === 'sig' && fan.colorMode === 'flat' && fan.primitive.hitTest(x, y)) {
        fan.greyOnly = !fan.greyOnly;
        this._applyFanColors(fan);
        return true;
      }
      if (fan.kind !== 'rank' || !fan.primitive.hitTest(x, y)) continue;
      fan.srView = !fan.srView;
      this._rankFan(fan);
      fan.primitive.update();
      return true;
    }
    return false;
  }

  /** A repeat Alt+. / Ctrl+. over a fan's first anchor (or a ranged fan's
   * end): advance it to the next of FAN_MODES (grey flat → amber → red/teal
   * weighted → slope-colored) or FAN_RANK_MODES, and past the last removes
   * it. Returns true if a fan was cycled or removed. */
  cycleFanAt(barIdx, kind) {
    const fan = this._fanAt(barIdx, kind);
    if (!fan) return false;
    const modes = fan.kind === 'rank' ? FAN_RANK_MODES : FAN_MODES;
    const next = modes.indexOf(fan.colorMode) + 1;
    if (next >= modes.length) {
      // Past the last mode: the fan goes away (and its undo step with it).
      this._removeFan(fan);
      this._manualFans = this._manualFans.filter(f => f !== fan);
      this._manualOrder = this._manualOrder.filter(o => o?.fan !== fan);
      return true;
    }
    fan.colorMode = modes[next];
    this._applyFanColors(fan);
    return true;
  }

  // ── PMM greedy extrema ────────────────────────────────────────────────────

  /**
   * Greedy backward-looking extrema selection. Picks the global max/min, masks
   * out a spacing window around it, and repeats until nAnchors are found.
   * Returns an array of bar indices (ascending), length ≤ nAnchors.
   */
  _greedyExtrema(values, n, mode, nAnchors, spacing) {
    const mask = new Uint8Array(n + 1).fill(1);
    const selected = [];
    for (let iter = 0; iter < nAnchors; iter++) {
      let bestIdx = -1;
      let bestVal = mode === 'valley' ? Infinity : -Infinity;
      for (let i = 0; i <= n; i++) {
        if (!mask[i]) continue;
        const v = values[i];
        if (mode === 'valley' ? v < bestVal : v > bestVal) { bestVal = v; bestIdx = i; }
      }
      if (bestIdx === -1) break;
      selected.push(bestIdx);
      const lo = Math.max(0, bestIdx - spacing);
      const hi = Math.min(n + 1, bestIdx + spacing + 1);
      for (let j = lo; j < hi; j++) mask[j] = 0;
    }
    return selected.sort((a, b) => a - b);
  }

  /**
   * Find the "other side" extremum bar within (anchorIdx, toIdx] to pair a
   * second aVWAP with a manual anchor's Volume Profile — the swing-high
   * aVWAP complementing a swing-low anchor, or vice versa, so the profile
   * reads with both channel boundaries drawn in, not just the one the user
   * happened to anchor on. The anchor is classed as a peak or valley by the
   * bars after it (see below) and the other side is always the opposite
   * extreme: the range's lowest low after a peak, highest high after a
   * valley. Returns { idx, isHigh } or null if the range is too short.
   */
  /** Other-side aVWAP's series color — transparent: ProfileLinePrimitive
   * draws it, in every profile mode. */
  _otherSideColor(entry) {
    return 'rgba(0,0,0,0)';
  }

  _otherSideExtremum(anchorIdx, toIdx) {
    if (toIdx <= anchorIdx) return null;
    // Which side the anchor is on, judged by what price does AFTER it (the
    // aVWAP and profile both run forward from it, so how price got there —
    // e.g. a big gap up into the anchor candle — doesn't matter): a peak if
    // its high stands above more of the next OTHER_SIDE_WINDOW bars' highs
    // than its low stands below their lows, a valley otherwise; a tie goes
    // by its close vs those bars' average close. Near the latest bar, with
    // too few bars after it, the bars before it fill out the window.
    const n = this._highs.length;
    let jEnd = Math.min(n - 1, anchorIdx + OTHER_SIDE_WINDOW);
    let jStart = anchorIdx + 1;
    if (jEnd - anchorIdx < 3) jStart = Math.max(0, anchorIdx - OTHER_SIDE_WINDOW);
    let peakScore = 0, valleyScore = 0, closeSum = 0, cnt = 0;
    for (let j = jStart; j <= jEnd; j++) {
      if (j === anchorIdx) continue;
      if (this._highs[j] < this._highs[anchorIdx]) peakScore++;
      if (this._lows[j]  > this._lows[anchorIdx])  valleyScore++;
      closeSum += this._closes[j]; cnt++;
    }
    const isPeak = peakScore !== valleyScore ? peakScore > valleyScore
      : cnt > 0 && this._closes[anchorIdx] >= closeSum / cnt;
    // The other side: the range's lowest low after a peak, highest high
    // after a valley.
    let idx = -1, val = isPeak ? Infinity : -Infinity;
    for (let i = anchorIdx + 1; i <= toIdx; i++) {
      const v = isPeak ? this._lows[i] : this._highs[i];
      if (isPeak ? v < val : v > val) { val = v; idx = i; }
    }
    return idx === -1 ? null : { idx, isHigh: !isPeak };
  }

  _buildPmmPools(configs) {
    // Same proportional-contrast opacity ramp as peaks/valleys (see _cfgTierColor):
    // each PMM config's rank among however many configs are actually enabled for that
    // side (valleys / peaks) determines its opacity, instead of every config sharing
    // one fixed 0.75 regardless of count.
    const cfgList = configs || [];
    const valleyCfgs = cfgList.filter(c => c.valleys);
    const peakCfgs   = cfgList.filter(c => c.peaks);
    let vRank = 0, pRank = 0;
    for (const cfg of cfgList) {
      const vSeries = cfg.valleys
        ? Array.from({ length: cfg.max_anchors },
            () => this._series(_cfgTierColor(38, 166, 154, vRank, valleyCfgs.length)[0], 2))
        : [];
      if (cfg.valleys) vRank++;
      const pSeries = cfg.peaks
        ? Array.from({ length: cfg.max_anchors },
            () => this._series(_cfgTierColor(239, 83, 80, pRank, peakCfgs.length)[0], 2))
        : [];
      if (cfg.peaks) pRank++;
      this._pmmPools.push({ ...cfg, vSeries, pSeries });
    }
  }

  // rankMaps: { peak: Map<cfgIdx, {rank, total}>, valley: Map<...> } — built per
  // reveal by _buildAnchorPools from whichever configs actually produced anchors,
  // so opacity spacing reflects how many configs of that type are really present.
  _anchorPoolStyle(key, rankMaps = {}) {
    if (ANCHOR_POOL_STYLE[key]) return ANCHOR_POOL_STYLE[key];
    // Dynamic per-config peaks/valleys: peak_c0, peak_c1, valley_c0, valley_c1, ...
    let m = key.match(/^peak_c(\d+)$/);
    if (m) {
      // Per-point styles (curve_opacity/curve_heatmap/slope_gradient) color every
      // point individually at reveal() time (see _vwapLineColored/_vwapLineSlope) —
      // rank-tiering the base series color/width here would be pointless (hue gets
      // overridden) and misleading (implies configs are still distinguishable by
      // rank, which these modes intentionally give up). Flat base color instead,
      // same as C_PEAK's own default — but thinner (1px) than the usual width-2
      // lines, since these modes are meant to be layered/compared against each
      // other and a thin line makes overlaps and crossings easier to read.
      if (_PER_POINT_STYLES.has(this._peaksStyle)) {
        return [C_PEAK, 1, 0];
      }
      const info = rankMaps.peak?.get(parseInt(m[1])) ?? { rank: 0, total: 1 };
      // 'shades_orange' — same tiered-by-opacity treatment as 'shades',
      // just a different base hue (matches Volume Profile's own default
      // color), so it's its own mutually-exclusive styling choice rather
      // than a separate toggle layered on top of the others.
      if (this._peaksStyle === 'shades_orange') {
        return _cfgTierColor(...ORANGE_RGB, info.rank, info.total);
      }
      const colorFn = this._peaksStyle === 'highlight_first' ? _highlightFirstColor
                    : this._peaksStyle === 'grayscale'       ? _grayscaleColor
                    : _cfgTierColor;
      return colorFn(239, 83, 80, info.rank, info.total);
    }
    m = key.match(/^valley_c(\d+)$/);
    if (m) {
      if (_PER_POINT_STYLES.has(this._valleysStyle)) {
        return [C_VALLEY, 1, 0];
      }
      const info = rankMaps.valley?.get(parseInt(m[1])) ?? { rank: 0, total: 1 };
      if (this._valleysStyle === 'shades_orange') {
        return _cfgTierColor(...ORANGE_RGB, info.rank, info.total);
      }
      const colorFn = this._valleysStyle === 'highlight_first' ? _highlightFirstColor
                     : this._valleysStyle === 'grayscale'      ? _grayscaleColor
                     : _cfgTierColor;
      return colorFn(38, 166, 154, info.rank, info.total);
    }
    return null;
  }

  _buildAnchorPools(anchors) {
    // Collect, per type (peak / valley), the set of config indices that actually
    // produced anchors — ranked so opacity spacing reflects the real count, not gaps
    // left by a config that produced zero anchors (e.g. too little history).
    const idxByType = {};
    for (const [key, events] of Object.entries(anchors || {})) {
      if (!events.length) continue;
      const m = key.match(/^(peak|valley)_c(\d+)$/);
      if (m) (idxByType[m[1]] ??= new Set()).add(parseInt(m[2]));
    }
    const rankMaps = {};
    for (const [type, idxSet] of Object.entries(idxByType)) {
      const sorted = [...idxSet].sort((a, b) => a - b);
      rankMaps[type] = new Map(sorted.map((idx, rank) => [idx, { rank, total: sorted.length }]));
    }

    for (const [key, events] of Object.entries(anchors || {})) {
      if (!events.length) continue;
      const style = this._anchorPoolStyle(key, rankMaps);
      if (!style) continue;
      const [color, lineWidth, lineStyle] = style;
      const series = events.map(() => this._series(color, lineWidth, lineStyle));
      // StDev bands — one reusable {k, upper, lower} series-set per slot,
      // same "N reusable slots filled by rank" convention as series itself
      // (all slots in one pool share this pool's own color/multiples
      // regardless of which specific anchor currently fills them).
      let bands = null;
      const isPeakKey   = /^peak_c\d+$/.test(key);
      const isValleyKey = /^valley_c\d+$/.test(key);
      const showStdev = isPeakKey ? this._peaksShowStdev : isValleyKey ? this._valleysShowStdev : false;
      if (showStdev) {
        const multiples = isPeakKey ? this._peaksStdevMults : this._valleysStdevMults;
        const kMin = Math.min(...multiples), kMax = Math.max(...multiples);
        bands = events.map(() => multiples.map(k => {
          const alpha = this._manualStdevAlpha(k, kMin, kMax);
          return {
            k,
            upper: this._series(`rgba(${color.match(/[\d.]+/g).slice(0, 3).join(',')},${alpha})`, 1, 2),
            lower: this._series(`rgba(${color.match(/[\d.]+/g).slice(0, 3).join(',')},${alpha})`, 1, 2),
          };
        }));
      }
      this._anchorPools[key] = {
        events: [...events].sort((a, b) => a.anchor_bar - b.anchor_bar),
        series,
        bands,
      };
    }
  }

  /**
   * Load event data and pre-build cumulative arrays.
   * Call once after bars are available.
   */
  load(bars, events) {
    this._bars    = bars;
    this._peaks       = [];   // retired — peaks/valleys now handled via _anchorPools
    this._valleys     = [];
    this._qqEvts      = [...(events.qqemod_events || [])].sort((a, b) => a.committed_bar - b.committed_bar);
    this._maxP        = 0;
    this._maxV        = 0;
    this._maxQQ       = events.max_qqemod   || 0;
    this._peaksHalf   = 0;
    this._valleysHalf = 0;
    // Single merged style choice — 'shades'/'highlight_first'/'grayscale' (rank-based,
    // see _anchorPoolStyle), 'curve_opacity'/'curve_heatmap' (per-point curvature
    // relative to this line's own history, see _vwapLineColored), or 'slope_gradient'
    // (per-point instantaneous slope, no history, see _vwapLineSlope) — all consulted
    // at reveal() time. curve_slope_window/curve_atr_period/slope_scale are separate
    // tuning knobs, only used when the style is one of the three per-point ones.
    this._peaksStyle   = events.peaks_style   || 'shades';
    this._valleysStyle = events.valleys_style || 'shades';
    // StDev bands (vwap +/- k*stdev) around every peak/valley anchor line —
    // one shared on/off + multiples per indicator (see _buildAnchorPools/
    // reveal(), which draw them via the same _vwapStdevBands the manual
    // anchor tool's '.' stdev bands already use).
    this._peaksShowStdev    = !!events.peaks_show_stdev;
    this._peaksStdevMults   = events.peaks_stdev_mults   || [1, 2];
    this._valleysShowStdev  = !!events.valleys_show_stdev;
    this._valleysStdevMults = events.valleys_stdev_mults || [1, 2];
    // ?? (not ||) for the alpha bounds — 0 is a meaningful, deliberate choice
    // (fully transparent "holes" at alphaMin) that || would wrongly discard.
    this._peaksCurveParams = {
      slopeWindow: events.peaks_curve_slope_window  || 5,
      atrPeriod:   events.peaks_curve_atr_period    || 14,
      slopeScale:  events.peaks_slope_scale         || 0.15,
      alphaMin:    events.peaks_slope_alpha_min     ?? SLOPE_ALPHA_MIN_DEFAULT,
      alphaMax:    events.peaks_slope_alpha_max     ?? SLOPE_ALPHA_MAX_DEFAULT,
    };
    this._valleysCurveParams = {
      slopeWindow: events.valleys_curve_slope_window || 5,
      atrPeriod:   events.valleys_curve_atr_period    || 14,
      slopeScale:  events.valleys_slope_scale         || 0.15,
      alphaMin:    events.valleys_slope_alpha_min     ?? SLOPE_ALPHA_MIN_DEFAULT,
      alphaMax:    events.valleys_slope_alpha_max     ?? SLOPE_ALPHA_MAX_DEFAULT,
    };
    this._atrCache = {};

    // Build O(1) VWAP lookup tables + price arrays for PMM
    const N = bars.length;
    this._cumPV   = new Float64Array(N);
    this._cumPV2  = new Float64Array(N);   // cumulative typical_price² × volume (average aVWAP σ)
    this._cumVol  = new Float64Array(N);
    this._highs   = new Float64Array(N);
    this._lows    = new Float64Array(N);
    // Per-bar (not cumulative) volume + typical price — needed by
    // _vwapStdevBands, which can't reuse the cumulative arrays the way
    // _vwapLine does (the running vwap term varies per anchor, so the
    // squared-deviation sum isn't a fixed prefix sum reusable across anchors).
    this._volumes = new Float64Array(N);
    this._typical = new Float64Array(N);
    this._closes  = new Float64Array(N);
    this._opens   = new Float64Array(N);
    let pv = 0, pv2 = 0, vol = 0;
    for (let i = 0; i < N; i++) {
      const b = bars[i];
      const h = b.High ?? b.high, l = b.Low ?? b.low, c = b.Close ?? b.close;
      const v = b.Volume ?? b.volume;
      this._highs[i]   = h;
      this._lows[i]    = l;
      this._closes[i]  = c;
      this._opens[i]   = b.Open ?? b.open ?? c;
      this._volumes[i] = v;
      this._typical[i] = (h + l + c) / 3;
      pv  += this._typical[i] * v;
      vol += v;
      pv2 += this._typical[i] * this._typical[i] * v;
      this._cumPV[i]  = pv;
      this._cumPV2[i] = pv2;
      this._cumVol[i] = vol;
    }

    this._buildPools();
    this._buildAnchorPools(events.avwap_anchors);
    this._buildPmmPools(events.pmm_configs);
  }

  // ── VWAP computation ──────────────────────────────────────────────────���───

  /**
   * Build a LightweightCharts line-data array for a VWAP anchored at
   * anchorIdx and running from anchorIdx to toIdx (inclusive).
   */
  _vwapLine(anchorIdx, toIdx) {
    const pvBase  = anchorIdx > 0 ? this._cumPV[anchorIdx - 1]  : 0;
    const volBase = anchorIdx > 0 ? this._cumVol[anchorIdx - 1] : 0;
    const data = [];
    for (let i = anchorIdx; i <= toIdx; i++) {
      const vol = this._cumVol[i] - volBase;
      if (vol > 0) {
        data.push({
          time:  (this._bars[i].Date || this._bars[i].date || '').slice(0, 10),
          value: (this._cumPV[i] - pvBase) / vol,
        });
      }
    }
    return data;
  }

  /**
   * Rolling-mean True Range (ATR) over the whole loaded series, memoized by
   * period — shared across every curve-colored line regardless of anchor,
   * same as calculate_avwap_atr (aVWAP.py) being computed once per df.
   */
  _getAtr(period) {
    if (this._atrCache[period]) return this._atrCache[period];
    const N = this._bars.length;
    const tr  = new Float64Array(N);
    const atr = new Float64Array(N).fill(NaN);
    for (let i = 0; i < N; i++) {
      const h = this._highs[i], l = this._lows[i];
      // Bar 0 has no prior close (Python's version leaves it NaN, poisoning
      // one extra bar's worth of rolling windows near the very start of the
      // series) — using plain high-low here instead is a deliberate, harmless
      // simplification: it only affects anchors within the first `period`
      // bars of the whole loaded series, which swing peaks/valleys never are.
      if (i === 0) {
        tr[i] = h - l;
      } else {
        const pc = this._closes[i - 1];
        tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
      }
    }
    let sum = 0;
    for (let i = 0; i < N; i++) {
      sum += tr[i];
      if (i >= period) sum -= tr[i - period];
      if (i >= period - 1) atr[i] = sum / period;
    }
    this._atrCache[period] = atr;
    return atr;
  }

  /**
   * Per-bar rgba(...) color from a straightening score — JS port of
   * avwap_curve_color (aVWAP.py). direction: +1/-1/0 (0 = not yet resolved).
   */
  _curveColor(s, style, baseRgb, hotRgb, direction) {
    const [br, bg, bb] = baseRgb;
    if (style === 'heatmap') {
      const [sr, sg, sb] = CURVE_SETTLE_RGB;
      const hot = direction > 0 ? CURVE_BULL_RGB : direction < 0 ? CURVE_BEAR_RGB : baseRgb;
      const r = Math.round(hot[0] + (sr - hot[0]) * s);
      const g = Math.round(hot[1] + (sg - hot[1]) * s);
      const b = Math.round(hot[2] + (sb - hot[2]) * s);
      return `rgba(${r},${g},${b},0.85)`;
    }
    // 'opacity' style — first half (s: 0->0.5): hue only, hotRgb -> baseRgb,
    // full opacity. Second half (s: 0.5->1): hue fixed at baseRgb, alpha only.
    const [hr, hg, hb] = hotRgb || baseRgb;
    const tHue   = Math.min(s / 0.5, 1);
    const tAlpha = Math.max((s - 0.5) / 0.5, 0);
    const r = Math.round(hr + (br - hr) * tHue);
    const g = Math.round(hg + (bg - hg) * tHue);
    const b = Math.round(hb + (bb - hb) * tHue);
    const alpha = (CURVE_OPACITY_MAX_ALPHA - (CURVE_OPACITY_MAX_ALPHA - CURVE_OPACITY_MIN_ALPHA) * tAlpha).toFixed(2);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  /**
   * Plain identity color (peak red / valley teal, same alpha as C_PEAK/
   * C_VALLEY) for the stretch right after an anchor where a per-point style
   * can't measure anything yet — shown as-is instead of running the "unknown"
   * case through the style's own hot/settle math, so every colored line
   * visibly starts as a normal peak/valley line before its coloring kicks in.
   */
  _identityColor(baseRgb) {
    return `rgba(${baseRgb[0]},${baseRgb[1]},${baseRgb[2]},0.75)`;
  }

  /**
   * Same as _vwapLine, but with a per-point 'color' field driven by the
   * line's own curve-to-straight state — JS port of
   * calculate_avwap_straightening (aVWAP.py), walked incrementally over the
   * rendered (vol > 0) points as they're built rather than a separate pass.
   * Deterministic regardless of toIdx (each point's color only depends on
   * bars from anchorIdx up to itself), so recomputing on every reveal() is
   * safe — same no-look-ahead property _vwapLine already has.
   */
  _vwapLineColored(anchorIdx, toIdx, style, baseRgb, hotRgb, slopeWindow, atrPeriod) {
    const pvBase  = anchorIdx > 0 ? this._cumPV[anchorIdx - 1]  : 0;
    const volBase = anchorIdx > 0 ? this._cumVol[anchorIdx - 1] : 0;
    const atr = this._getAtr(atrPeriod);
    const data = [];
    let bestAbsSlope = -Infinity;
    let sign = 0;
    for (let i = anchorIdx; i <= toIdx; i++) {
      const vol = this._cumVol[i] - volBase;
      if (vol <= 0) continue;
      const value = (this._cumPV[i] - pvBase) / vol;
      const pointIdx = data.length;

      let straightening = null;
      let known = false;
      if (pointIdx >= slopeWindow) {
        const atrVal = atr[i];
        if (atrVal > 0) {
          known = true;
          const prevValue = data[pointIdx - slopeWindow].value;
          const normSlope = (value - prevValue) / slopeWindow / atrVal;
          const absSlope  = Math.abs(normSlope);
          if (absSlope >= bestAbsSlope) {
            bestAbsSlope = absSlope;
            if (normSlope !== 0) sign = normSlope > 0 ? 1 : -1;
          }
          if (bestAbsSlope > 0) straightening = 1.0 - absSlope / bestAbsSlope;
        }
      }

      let color;
      if (!known) {
        color = this._identityColor(baseRgb);
      } else {
        const s = straightening == null ? 0.0 : Math.min(Math.max(straightening, 0), 1);
        color = this._curveColor(s, style, baseRgb, hotRgb, sign);
      }

      data.push({
        time:  (this._bars[i].Date || this._bars[i].date || '').slice(0, 10),
        value,
        color,
      });
    }
    return data;
  }

  /**
   * Per-bar rgba(...) color from a signed ATR-normalized slope alone — no
   * reference to the line's own history (contrast with _curveColor above,
   * which normalizes against this line's own running-peak slope). Rising
   * fades in toward SLOPE_UP_RGB, falling toward SLOPE_DOWN_RGB, near-zero
   * stays at SLOPE_FLAT_RGB; intensity (both hue and alpha) saturates at
   * |normSlope| = scale, so flat stretches don't just gray out — they fade
   * toward near-transparent, leaving visible "holes" where nothing's moving.
   */
  _slopeColor(normSlope, scale, alphaMin, alphaMax) {
    const s = scale > 0 ? scale : 1;
    const t = Math.min(Math.abs(normSlope) / s, 1);
    const hot = normSlope > 0 ? SLOPE_UP_RGB : normSlope < 0 ? SLOPE_DOWN_RGB : SLOPE_FLAT_RGB;
    const [nr, ng, nb] = SLOPE_FLAT_RGB;
    const r = Math.round(nr + (hot[0] - nr) * t);
    const g = Math.round(ng + (hot[1] - ng) * t);
    const b = Math.round(nb + (hot[2] - nb) * t);
    const alpha = (alphaMin + (alphaMax - alphaMin) * t).toFixed(2);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  /**
   * Same as _vwapLine, but with a per-point 'color' field driven purely by
   * that point's own instantaneous slope — deliberately simpler than
   * _vwapLineColored: no running-peak tracking, no "how far has this line
   * settled from its own sharpest move" framing, just the current derivative.
   * Points before slopeWindow bars (or wherever ATR isn't defined yet) render
   * as the plain peak/valley identity color instead — there's no slope to
   * measure yet, so showing an assumed value (even neutral) would be a guess;
   * the plain color makes clear the algorithm hasn't started yet, same as
   * _vwapLineColored's own pre-measurement stretch.
   */
  _vwapLineSlope(anchorIdx, toIdx, baseRgb, slopeWindow, atrPeriod, slopeScale, alphaMin, alphaMax) {
    const pvBase  = anchorIdx > 0 ? this._cumPV[anchorIdx - 1]  : 0;
    const volBase = anchorIdx > 0 ? this._cumVol[anchorIdx - 1] : 0;
    const atr = this._getAtr(atrPeriod);
    const data = [];
    for (let i = anchorIdx; i <= toIdx; i++) {
      const vol = this._cumVol[i] - volBase;
      if (vol <= 0) continue;
      const value = (this._cumPV[i] - pvBase) / vol;
      const pointIdx = data.length;

      let normSlope = 0;
      let known = false;
      if (pointIdx >= slopeWindow) {
        const atrVal = atr[i];
        if (atrVal > 0) {
          known = true;
          const prevValue = data[pointIdx - slopeWindow].value;
          normSlope = (value - prevValue) / slopeWindow / atrVal;
        }
      }

      data.push({
        time:  (this._bars[i].Date || this._bars[i].date || '').slice(0, 10),
        value,
        color: known ? this._slopeColor(normSlope, slopeScale, alphaMin, alphaMax) : this._identityColor(baseRgb),
      });
    }
    return data;
  }

  /**
   * Build vwap +/- k*stdev band line-data (one {upper, lower} pair per k in
   * multiples) for a VWAP anchored at anchorIdx, running through toIdx.
   * Same formula as the server's calculate_avwap_stdev (aVWAP.py): cumulative
   * volume-weighted squared deviation of each bar's typical price from the
   * RUNNING vwap at that same bar (not the final vwap) — so a manually
   * placed anchor's bands match what aVWAP_pinch's own show_stdev_bands
   * would draw for the same anchor point.
   *
   * Can't reuse the global _cumPV/_cumVol prefix-sum trick _vwapLine uses:
   * that trick works because plain vwap is a ratio of prefix-sum
   * differences, but here the per-bar term depends on that bar's own running
   * vwap, which is different for every possible anchor — so this walks the
   * range directly, same O(range) cost per call as _vwapLine itself.
   */
  _vwapStdevBands(anchorIdx, toIdx, multiples) {
    const pvBase  = anchorIdx > 0 ? this._cumPV[anchorIdx - 1]  : 0;
    const volBase = anchorIdx > 0 ? this._cumVol[anchorIdx - 1] : 0;
    const kMin = Math.min(...multiples), kMax = Math.max(...multiples);
    const bands = multiples.map(k => ({ k, upper: [], lower: [] }));
    let cumSqDev = 0;
    for (let i = anchorIdx; i <= toIdx; i++) {
      const vol = this._cumVol[i] - volBase;
      if (vol <= 0) continue;
      const vwap = (this._cumPV[i] - pvBase) / vol;
      const dev  = this._typical[i] - vwap;
      cumSqDev += this._volumes[i] * dev * dev;
      const stdev = Math.sqrt(cumSqDev / vol);
      const time  = (this._bars[i].Date || this._bars[i].date || '').slice(0, 10);
      for (const band of bands) {
        band.upper.push({ time, value: vwap + band.k * stdev });
        band.lower.push({ time, value: vwap - band.k * stdev });
      }
    }
    return { bands, kMin, kMax };
  }

  /** Tightest band (smallest k) most visible, wider bands fade out — same
   * interpolation col_styles.py uses for aVWAP_pinch's own stdev bands. */
  _manualStdevAlpha(k, kMin, kMax) {
    const t = kMax > kMin ? (k - kMin) / (kMax - kMin) : 0;
    return MANUAL_STDEV_MAX_ALPHA - (MANUAL_STDEV_MAX_ALPHA - MANUAL_STDEV_MIN_ALPHA) * t;
  }

  /** Per-bar aVWAP and σ over [anchorIdx, toIdx] (same running-σ math as
   * _vwapStdevBands; NaN before the first traded bar) plus the span's
   * Volume Profile — the data a σ-band cloud is drawn from. */
  _stdevCloudData(anchorIdx, toIdx) {
    const len = Math.max(0, toIdx - anchorIdx + 1);
    const vwap = new Float64Array(len).fill(NaN), sd = new Float64Array(len).fill(NaN);
    const pvBase  = anchorIdx > 0 ? this._cumPV[anchorIdx - 1]  : 0;
    const volBase = anchorIdx > 0 ? this._cumVol[anchorIdx - 1] : 0;
    let cumSqDev = 0;
    for (let i = anchorIdx; i <= toIdx; i++) {
      const vol = this._cumVol[i] - volBase;
      if (vol <= 0) continue;
      const v = (this._cumPV[i] - pvBase) / vol;
      const dev = this._typical[i] - v;
      cumSqDev += this._volumes[i] * dev * dev;
      vwap[i - anchorIdx] = v;
      sd[i - anchorIdx] = Math.sqrt(cumSqDev / vol);
    }
    // Per-bar slope of the aVWAP (relative change per bar) and its
    // AVWAP_SLOPE_PCTL magnitude, for the 'sigma' mode's slope coloring.
    const slope = new Float64Array(len).fill(0);
    for (let j = 1; j < len; j++) {
      if (!Number.isNaN(vwap[j]) && !Number.isNaN(vwap[j - 1]) && vwap[j - 1] !== 0) slope[j] = (vwap[j] - vwap[j - 1]) / vwap[j - 1];
    }
    const mags = Array.from(slope, Math.abs).filter(m => m > 0).sort((a, b) => a - b);
    const slopeRef = mags.length ? mags[Math.min(mags.length - 1, Math.floor(AVWAP_SLOPE_PCTL * (mags.length - 1)))] : 1;
    return { from: anchorIdx, to: toIdx, vwap, sd, slope, slopeRef,
             vp: len ? this._vpHistogram(anchorIdx, toIdx, FAN_VP_BINS) : null };
  }

  /** Record a chart-level undo step (Shift+K candle mode) in the shared undo
   * order, so Shift+X / Ctrl+Z undo it in sequence with anchors and fans.
   * undoManualAnchor hands it back as-is. */
  pushUndoStep(step) {
    this._manualOrder.push(step);
  }

  /** Latest stdev-band ('.' '.') anchor entry, else the latest manual anchor of any kind, or null. */
  _referenceAnchorEntry() {
    const ids = this._manualOrder.filter(o => typeof o === 'string' && this._manualSeries[o]);
    const pick = [...ids].reverse().find(id => this._manualSeries[id].kind === 'stdev') ?? ids[ids.length - 1];
    return pick ? this._manualSeries[pick] : null;
  }

  /** Bar index of that reference anchor (see _referenceAnchorEntry), or null. */
  referenceAnchorIdx() {
    return this._referenceAnchorEntry()?.anchorIdx ?? null;
  }

  /** The newest Ctrl+. ranked fan's measure (a FAN_RANK_MODES entry) and
   * whether its support / resistance view is on, or null without one — the
   * Shift+N candle colorings' weighted distribution follows it. */
  rankFanMeasure() {
    const fan = [...this._manualFans].reverse().find(f => f.kind === 'rank');
    return fan ? { mode: fan.colorMode, sr: !!fan.srView } : null;
  }

  /** Reference for the chart's 'sigma' candle mode: per-bar aVWAP / σ of
   * the most recently placed stdev-band anchor (else the most recent manual
   * anchor of any kind) up to bar n, or null if there's none. */
  sigmaReference(n) {
    const e = this._referenceAnchorEntry();
    if (!e) return null;
    const toIdx = e.fixedEnd != null ? Math.min(e.fixedEnd, n) : n;
    return toIdx >= e.anchorIdx ? this._stdevCloudData(e.anchorIdx, toIdx) : null;
  }

  // ── Reveal ────────────────────────────────────────────────────────────────

  reveal(n) {
    if (!this._cumPV) return;
    this._lastN = n;

    // ── Peaks ────────────────────────────────────────────────────────────
    // A peak at bar P is only visible once bar P + peaksHalf has been reached
    // (the centered rolling window requires that many future bars to confirm it).
    const activePeaks = [];
    for (let i = this._peaks.length - 1; i >= 0 && activePeaks.length < this._maxP; i--) {
      if (this._peaks[i] + this._peaksHalf <= n) activePeaks.push(this._peaks[i]);
    }
    for (let i = 0; i < this._maxP; i++) {
      const a = activePeaks[i];
      this._pPool[i].setData(a !== undefined ? this._vwapLine(a, n) : []);
    }

    // ── Valleys ────────────────────────────────────────────────────────────
    const activeValleys = [];
    for (let i = this._valleys.length - 1; i >= 0 && activeValleys.length < this._maxV; i--) {
      if (this._valleys[i] + this._valleysHalf <= n) activeValleys.push(this._valleys[i]);
    }
    for (let i = 0; i < this._maxV; i++) {
      const a = activeValleys[i];
      this._vPool[i].setData(a !== undefined ? this._vwapLine(a, n) : []);
    }

    // ── QQEMOD ───────────────────────────────────────────────────────────
    if (this._maxQQ > 0) {
      const bearAnchors = [];
      const bullAnchors = [];
      for (const ev of this._qqEvts) {
        if (ev.committed_bar > n) break;
        if (ev.direction === 'bear') {
          bearAnchors.push(ev.anchor_bar);
          if (bearAnchors.length > this._maxQQ) bearAnchors.shift();
        } else {
          bullAnchors.push(ev.anchor_bar);
          if (bullAnchors.length > this._maxQQ) bullAnchors.shift();
        }
      }
      for (let i = 0; i < this._maxQQ; i++) {
        this._qbPool[i].setData(bearAnchors[i] !== undefined ? this._vwapLine(bearAnchors[i], n) : []);
        this._qlPool[i].setData(bullAnchors[i] !== undefined ? this._vwapLine(bullAnchors[i], n) : []);
      }
    }

    // ── Generic anchor pools (OB / BoS / CHoCH / gap / peaks / valleys) ───
    for (const [key, pool] of Object.entries(this._anchorPools)) {
      const active = [];
      for (let i = pool.events.length - 1; i >= 0; i--) {
        const ev = pool.events[i];
        if (ev.vf > n) continue;
        if (ev.da !== undefined && n >= ev.da) continue;
        // eb (end_bar): freeze the line at this bar rather than extending to n
        active.push({ ab: ev.anchor_bar, toIdx: ev.eb !== undefined ? Math.min(ev.eb, n) : n });
      }
      // Per-point coloring — one of the merged 'styling' choices (see CURVE_*/
      // SLOPE_* constants above and _anchorPoolStyle) — overrides the pool's flat
      // series color when that's what this config's own styling picked.
      const isPeak   = /^peak_c\d+$/.test(key);
      const isValley = /^valley_c\d+$/.test(key);
      const styleVal   = isPeak ? this._peaksStyle : isValley ? this._valleysStyle : null;
      const curveStyle = styleVal === 'curve_opacity' ? 'opacity'
                        : styleVal === 'curve_heatmap' ? 'heatmap'
                        : 'none';
      const isSlope    = styleVal === 'slope_gradient';
      const curveKind  = isPeak ? 'peak' : isValley ? 'valley' : null;
      const curveParams = isPeak ? this._peaksCurveParams : this._valleysCurveParams;
      for (let i = 0; i < pool.series.length; i++) {
        const item = active[i];
        if (item === undefined) {
          pool.series[i].setData([]);
        } else if (isSlope) {
          pool.series[i].setData(this._vwapLineSlope(
            item.ab, item.toIdx, CURVE_BASE_RGB[curveKind],
            curveParams.slopeWindow, curveParams.atrPeriod, curveParams.slopeScale,
            curveParams.alphaMin, curveParams.alphaMax,
          ));
        } else if (curveStyle !== 'none') {
          pool.series[i].setData(this._vwapLineColored(
            item.ab, item.toIdx, curveStyle,
            CURVE_BASE_RGB[curveKind], CURVE_HOT_RGB[curveKind],
            curveParams.slopeWindow, curveParams.atrPeriod,
          ));
        } else {
          pool.series[i].setData(this._vwapLine(item.ab, item.toIdx));
        }
        const slotBands = pool.bands?.[i];
        if (slotBands) {
          if (item === undefined) {
            for (const band of slotBands) { band.upper.setData([]); band.lower.setData([]); }
          } else {
            const { bands: bandData } = this._vwapStdevBands(item.ab, item.toIdx, slotBands.map(b => b.k));
            for (let bi = 0; bi < slotBands.length; bi++) {
              slotBands[bi].upper.setData(bandData[bi].upper);
              slotBands[bi].lower.setData(bandData[bi].lower);
            }
          }
        }
      }
    }

    // ── PMM — recompute greedy anchors on bars[0..n] at every step ───────
    for (const p of this._pmmPools) {
      if (p.valleys && p.vSeries.length) {
        const anchors = this._greedyExtrema(this._lows, n, 'valley', p.max_anchors, p.spacing);
        for (let i = 0; i < p.vSeries.length; i++) {
          p.vSeries[i].setData(anchors[i] !== undefined ? this._vwapLine(anchors[i], n) : []);
        }
      }
      if (p.peaks && p.pSeries.length) {
        const anchors = this._greedyExtrema(this._highs, n, 'peak', p.max_anchors, p.spacing);
        for (let i = 0; i < p.pSeries.length; i++) {
          p.pSeries[i].setData(anchors[i] !== undefined ? this._vwapLine(anchors[i], n) : []);
        }
      }
    }

    // ── Manual (click-placed) anchors ─────────────────────────────────────
    for (const entry of Object.values(this._manualSeries)) {
      this._renderManualEntry(entry.anchorIdx, entry);
    }
    for (const fan of this._manualFans) this._renderFan(fan);
  }

  /**
   * Recompute and set one manual anchor's vwap/bands/profile data for its
   * current end point — fixedEnd (set at creation time for a ranged
   * anchor, see createRangedManualAnchor) caps how far it grows: it still
   * tracks this._lastN normally until replay reaches fixedEnd, then
   * freezes there instead of continuing to extend to "now" like a plain
   * (unranged) manual anchor does. Called from reveal()'s main loop.
   */
  /** Mode / click-view adjustments to a '<' / Ctrl+, payload before it's
   * drawn — shared by the profile and its developing rows. asHeat: drawn as
   * a heatmap (Ctrl+, or a developing row). Returns the normal / 'both'
   * profile's { poc, vah, val } (for clicks), else null. */
  _styleVpPayload(entry, payload, asHeat) {
    // A pair's half (see _showPair): every mode in its side's red / teal —
    // the normal / LVN histogram through VolumeProfileSeries' own bear / bull
    // colors, the others' bars and POC lines recolored; where a mode tells
    // two kinds of level apart by color ('both', liquidity vs volume), the
    // lesser kind is drawn fainter (PAIR_DIM) instead.
    if (entry.pairSide) {
      const c = entry.pairRgb;
      Object.assign(payload, { directionalColor: true, dir: entry.pairSide === 'hi' ? 'bear' : 'bull', pocRgb: c,
        dualRgb: [c, c], dualLvnAlpha: PAIR_DIM });
      if (payload.wickRgb) payload.wickRgb = c;
      if (payload.diffBins) {
        payload.diffPosRgb = c;
        if (payload.diffNegRgb) payload.diffNegRgb = c;
        if (payload.diffColors) payload.diffColors = payload.diffColors.map(x => (x ? c : null));
      }
    }
    if (entry.vpMode === VP_MODE_BOTH) {
      payload.dualHistogram = true;
    } else if (entry.vpMode === VP_MODE_CONNECT) {
      // Connected: no histogram and no floating POC lines — the aVWAPs
      // (ProfileLinePrimitive) carry the profile, POC marked yellow.
      payload.showHistogram = false;
      payload.poc = null;
    }
    // POC lines only where they read as one clear level: the normal and
    // the liquidity profiles. Elsewhere (LVN, both, wick map, rejection,
    // liquidity vs volume) they cluttered the chart more than they helped.
    if (entry.vpMode !== VP_MODE_NORMAL && entry.vpMode !== VP_MODE_LIQ) {
      payload.poc = null;
      payload.lvnPoc = null;
    }
    const { lo, bs, bins } = payload;
    let pv = null;
    if (entry.vpMode === VP_MODE_NORMAL) {
      // Normal mode: the value area, drawn once clicked.
      pv = this._vpPocValueArea(lo, bs, bins, MANUAL_VP_VALUE_AREA_PCT);
      if (entry.vaShown) {
        payload.vah = pv.vah; payload.val = pv.val;
        // Heatmap: as the σ-space profile's value-area view.
        if (asHeat) Object.assign(payload, { vaHide: true, pocBand: pv.poc, pocBandRgb: SIGPROF_POC_RGB, pocBandAlpha: SIGPROF_POC_ALPHA });
        // '<' third click: the value area and POC lines alone, no histogram.
        else if (entry.vaView === 2) payload.showHistogram = false;
      }
    } else if (entry.vpMode === VP_MODE_BOTH) {
      // 'both' (bars or the Ctrl+, heatmap): clicked, only the orange levels
      // — the mounds, the indigo side hidden (see SIGPROF_POC_ALPHA's note).
      pv = this._vpPocValueArea(lo, bs, bins, MANUAL_VP_VALUE_AREA_PCT);
      if (entry.lvnHidden) payload.dualHideLvn = true;
    }
    if (asHeat) {
      // Ctrl+, — the same mode as a heatmap: full-width bands, value as
      // opacity; no POC lines (the bands themselves show the peaks).
      payload.barStyle = 'heatmap';
      payload.heatmapOpacity = MANUAL_HEAT_OPACITY;
      payload.poc = null;
      payload.lvnPoc = null;
      // 'both', clicked: its POC line (see SIGPROF_POC_ALPHA's note).
      if (entry.vpMode === VP_MODE_BOTH && entry.lvnHidden) payload.poc = pv.poc;
    }
    return pv;
  }

  /** Attach / refresh (grid { lo, bs, nb }: the profile's price levels) or
   * detach (null) a '<' / Ctrl+, profile's developing view (see
   * ProfileDevPrimitive). */
  _setVpDev(entry, grid, toIdx) {
    if (!grid) {
      if (entry.vpDevPrim) { try { entry.vwap.detachPrimitive(entry.vpDevPrim); } catch (_) {} }
      entry.vpDevPrim = null;
      entry._vpDev = null;
      return;
    }
    entry._vpDev = grid;
    entry._toIdx = toIdx;
    if (!entry.vpDevPrim) {
      entry.vpDevPrim = new ProfileDevPrimitive(entry, this);
      entry.vwap.attachPrimitive(entry.vpDevPrim);
    }
    entry.vpDevPrim.update();
  }

  /** A rejection vs acceptance profile's developing view (see DiffRuns):
   * a DiffRuns over entry._vpDev's price levels up to toIdx — per level, the
   * bar its current run of same-signed D (unfiltered) began and its wick /
   * body volume bar by bar. Cached per levels, end and data. */
  _vpDiffStarts(entry, toIdx) {
    const hd = entry._vpDev, key = [entry.anchorIdx, toIdx, hd.lo, hd.bs, hd.nb].join('|');
    if (entry._vpStartsKey === key && entry._vpStartsBars === this._bars) return entry._vpStarts;
    const n = hd.nb, up = new Float64Array(n), lo = new Float64Array(n), body = new Float64Array(n), D = new Float64Array(n);
    const run = new DiffRuns(n, entry.anchorIdx);
    const wick = new Float64Array(n);
    for (let i = entry.anchorIdx; i <= toIdx; i++) {
      if (this._volumes[i] > 0 && this._highs[i] > this._lows[i]) {
        this._addWickBar(i, hd.lo, hd.bs, up, lo, body);
        let W = 0, V = 0;
        for (let k = 0; k < n; k++) { wick[k] = up[k] + lo[k]; W += wick[k]; V += wick[k] + body[k]; }
        if (W > 0) {
          for (let k = 0; k < n; k++) D[k] = wick[k] / W - (wick[k] + body[k]) / V;
          run.step(D, i);
        }
      }
      run.keep(i, wick, body);
    }
    entry._vpStartsKey = key; entry._vpStartsBars = this._bars;
    return (entry._vpStarts = run);
  }

  /** The developing view's column for bar i (see ProfileDevPrimitive): the
   * profile's mode over [anchorIdx, i] on its price levels, as heatmap cells
   * ({ i, rgb, a }), the column's own POC in its mode's color — or null.
   * Cached per mode, levels, click state and data. */
  _vpRow(entry, i) {
    const hd = entry._vpDev;
    if (!hd || i < entry.anchorIdx) return null;
    const key = [entry.vpMode, hd.lo, hd.bs, hd.nb, !!entry.vaShown, !!entry.lvnHidden].join('|');
    if (entry._vpRowsKey !== key || entry._vpRowsBars !== this._bars) {
      entry._vpRows = new Map(); entry._vpRowsKey = key; entry._vpRowsBars = this._bars;
    }
    if (entry._vpRows.has(i)) return entry._vpRows.get(i);
    const m = entry.vpMode;
    const payload = this._vpPayload(entry.anchorIdx, i, m === VP_MODE_LVN, m === VP_MODE_WICK, m === VP_MODE_DIFF,
      m === VP_MODE_LIQ, m === VP_MODE_LDIV, { priceMin: hd.lo, binSize: hd.bs });
    let cells = null;
    if (payload) {
      // The mode's own POC (before styling drops the lines).
      const pocP = payload.poc, pocRgb = payload.pocRgb;
      this._styleVpPayload(entry, payload, true);
      // Connected: drawn as 'both' (its aVWAPs carry the split otherwise).
      if (m === VP_MODE_CONNECT) { payload.showHistogram = true; payload.dualHistogram = true; }
      // Only the levels traded so far: LVN / 'both' count untraded levels as
      // the thinnest, which would light up every level price hasn't reached.
      let pMin = Infinity, pMax = -Infinity;
      for (let j = entry.anchorIdx; j <= i; j++) {
        if (!(this._volumes[j] > 0)) continue;
        if (this._lows[j] < pMin) pMin = this._lows[j];
        if (this._highs[j] > pMax) pMax = this._highs[j];
      }
      const kMin = Math.floor((pMin - hd.lo) / hd.bs), kMax = Math.floor((pMax - hd.lo) / hd.bs);
      cells = heatmapCells(payload).filter(c => c.i >= kMin && c.i <= kMax);
      // The column's POC — normal's value-area view already bands it.
      if (pocP != null && !(m === VP_MODE_NORMAL && entry.vaShown)) {
        const k = Math.floor((pocP - hd.lo) / hd.bs);
        const [rgb, a] = m === VP_MODE_NORMAL || m === VP_MODE_BOTH || m === VP_MODE_CONNECT ? [SIGPROF_POC_RGB, SIGPROF_POC_ALPHA]
          : m === VP_MODE_LVN ? [VP_RGB_LVN, SIGPROF_POC_OWN_ALPHA] : [pocRgb ?? C_SIGPROF_POC_WHITE, SIGPROF_POC_OWN_ALPHA];
        cells = cells.filter(c => c.i !== k);
        cells.push({ i: k, rgb, a });
      }
    }
    entry._vpRows.set(i, cells);
    return cells;
  }

  _renderManualEntry(anchorIdx, entry) {
    if (entry.pair) { this._renderPair(entry); return; }
    const n = this._lastN;
    const toIdx = entry.fixedEnd != null ? Math.min(entry.fixedEnd, n) : n;
    if (entry.avgOnly) {
      this._fillAvgVwap(entry, anchorIdx, toIdx);
      const data = [];
      for (let i = anchorIdx; i <= toIdx; i++) {
        if (!Number.isNaN(entry._avg[i])) data.push({ time: (this._bars[i].Date || this._bars[i].date || '').slice(0, 10), value: entry._avg[i] });
      }
      entry.vwap.setData(data);
    } else entry.vwap.setData(this._vwapLine(anchorIdx, toIdx));
    if (entry.linePrim) {
      entry._line = this._lineStyleData(entry, toIdx);
      entry.linePrim.update();
    }
    if (entry.shape || entry.sigProf) {
      if (entry.shape && !entry.avgOnly) this._fillAvgVwap(entry, anchorIdx, toIdx);   // fan edges (avgOnly filled it above)
      entry._toIdx = toIdx;
      // The line's per-bar mean / σ, for the zones.
      if (entry.avgOnly) entry._sigma = { mean: i => entry._avg[i], sd: i => entry._avgSd[i] };
      else {
        const c = this._stdevCloudData(anchorIdx, toIdx);
        entry._sigma = { mean: i => (i < c.from || i > c.to ? NaN : c.vwap[i - c.from]), sd: i => (i < c.from || i > c.to ? NaN : c.sd[i - c.from]) };
      }
      if (entry.sigProf) entry._sigProf = this._sigmaProfile(entry, anchorIdx, toIdx);
      entry.shapePrim?.update();
      entry.sigPrim?.update();
    }
    if (entry.bands.length && entry.avgOnly) {
      for (const b of entry.bands) {
        const up = [], dn = [];
        for (let i = anchorIdx; i <= toIdx; i++) {
          const m = entry._avg[i], sd = entry._avgSd[i];
          if (Number.isNaN(m) || Number.isNaN(sd)) continue;
          const time = (this._bars[i].Date || this._bars[i].date || '').slice(0, 10);
          up.push({ time, value: m + b.k * sd }); dn.push({ time, value: m - b.k * sd });
        }
        b.upper.setData(up); b.lower.setData(dn);
      }
    } else if (entry.bands.length) {
      const { bands: bandData } = this._vwapStdevBands(anchorIdx, toIdx, entry.bands.map(b => b.k));
      for (let i = 0; i < entry.bands.length; i++) {
        entry.bands[i].upper.setData(bandData[i].upper);
        entry.bands[i].lower.setData(bandData[i].lower);
      }
    }
    if (entry.profile || entry.lines) {
      const wick = entry.vpMode === VP_MODE_WICK, diff = entry.vpMode === VP_MODE_DIFF, liq = entry.vpMode === VP_MODE_LIQ;
      const ldiv = entry.vpMode === VP_MODE_LDIV;
      const payload = this._vpPayload(anchorIdx, toIdx, entry.vpMode === VP_MODE_LVN, wick, diff, liq, ldiv);
      // Profile data for ProfileLinePrimitive ("Both" mode aVWAP coloring).
      entry._vp = payload ? { lo: payload.lo, bs: payload.bs, bins: payload.bins,
        upper: payload.wickUpper, lower: payload.wickLower, diff: payload.diffBins } : null;
      entry._toIdx = toIdx;
      if (entry.lines) this._fillAvgVwap(entry, anchorIdx, toIdx);
      // The mode's peak levels — colored on the aVWAPs.
      entry._peaks = !payload ? null : wick ? wickPeakColors(payload.wickUpper, payload.wickLower)
        : diff || liq || ldiv ? diffPeakColors(payload.diffBins)
        : profilePeakColors(payload.bins,
          entry.vpMode === VP_MODE_NORMAL ? 'hvn' : entry.vpMode === VP_MODE_LVN ? 'lvn' : 'both');

      if (entry.lines) {
        if (!entry.profileLinePrim) {
          entry.profileLinePrim = new ProfileLinePrimitive(this, entry);
          entry.vwap.attachPrimitive(entry.profileLinePrim);
        }
        entry.profileLinePrim.update();
      }
      if (!entry.profile) {
        // 'M' lines only — nothing more to draw.
      } else if (payload) {
        const pv = this._styleVpPayload(entry, payload, entry.heat);
        // What a click needs to find this profile (see PROFILE_CLICK_LINE_PX).
        const { lo, bs, bins } = payload, max = Math.max(...bins);
        entry._vpHit = null;
        if (entry.vpMode === VP_MODE_NORMAL) {
          entry._vpHit = { lo, bs, bins, max, poc: pv.poc, from: anchorIdx, to: toIdx,
                           vaLo: Math.round((pv.val - lo) / bs), vaHi: Math.round((pv.vah - lo) / bs) - 1 };
        } else if (entry.vpMode === VP_MODE_BOTH) {
          entry._vpHit = { lo, bs, bins, max, poc: pv.poc, from: anchorIdx, to: toIdx, both: true };
        }
        entry._vpSpan = { lo, bs, bins, max, from: anchorIdx, to: toIdx };   // Shift+click, any mode
        // Developing view (Shift+click, see ProfileDevPrimitive): the profile
        // itself is kept but drawn invisible, not emptied — an empty series
        // can't map a click's y to a price, and its autoscale range stays.
        this._setVpDev(entry, entry.vpDev ? { lo, bs, nb: bins.length } : null, toIdx);
        if (entry.vpDev) Object.assign(payload, { barStyle: 'heatmap', heatmapOpacity: 0, poc: null, lvnPoc: null, vah: null, val: null, pocBand: null });
        const startTime = (this._bars[anchorIdx].Date || this._bars[anchorIdx].date || '').slice(0, 10);
        const endTime   = (this._bars[toIdx].Date     || this._bars[toIdx].date     || '').slice(0, 10);
        entry.profile.setData([{ time: startTime, ...payload }, { time: endTime, ...payload }]);
      } else {
        this._setVpDev(entry, null);
        entry._vpSpan = null;
        entry.profile.setData([]);
      }
    }
    if (entry.otherSide) {
      const ext = this._otherSideExtremum(anchorIdx, toIdx);
      if (ext) {
        if (!entry.otherSide.line) {
          entry.otherSide.line = this._series(this._otherSideColor(entry), 2, 1); // lineStyle 1 = dotted
        }
        entry.otherSide.line.setData(this._vwapLine(ext.idx, toIdx));
        entry._otherIdx = ext.idx;
        entry._otherIsHigh = ext.isHigh;
      } else {
        entry.otherSide.line?.setData([]);
        entry._otherIdx = null;
      }
      entry.profileLinePrim?.update();
    }
  }

  /** The profile's average aVWAP (see C_PROFILE_AVG) into entry._avg, by bar
   * index (NaN outside [anchorIdx, toIdx]): at bar i, the mean of the aVWAPs
   * anchored at anchorIdx … i, each counted equally. A bar's value doesn't
   * depend on the end bar, so values are cached and only bars past the
   * computed ones are filled (replay steps forward add one bar each). */
  _fillAvgVwap(entry, anchorIdx, toIdx) {
    const N = this._bars.length;
    if (!entry._avg || entry._avg.length !== N) {
      entry._avg = new Float64Array(N).fill(NaN); entry._avgSd = new Float64Array(N).fill(NaN); entry._avgTo = anchorIdx - 1;
      entry._fanLo = new Float64Array(N).fill(NaN); entry._fanHi = new Float64Array(N).fill(NaN);
      entry._avgFanLo = new Float64Array(N).fill(NaN); entry._avgFanHi = new Float64Array(N).fill(NaN);
    }
    const avg = entry._avg, avgSd = entry._avgSd, cumPV = this._cumPV, cumPV2 = this._cumPV2, cumVol = this._cumVol;
    // The fans' shapes ('.' / Shift+. third press): lowest / highest of those
    // aVWAPs, and of the average aVWAPs anchored at each of those candles.
    const fanLo = entry._fanLo, fanHi = entry._fanHi, avgFanLo = entry._avgFanLo, avgFanHi = entry._avgFanHi;
    for (let i = entry._avgTo + 1; i <= toIdx; i++) {
      // sum: Σ aVWAPₐ; sum2: Σ (volume-weighted mean of p² since a). The
      // mix's variance is mean(sum2) − average² (= mean of σₐ² + (aVWAPₐ − average)²).
      // Newest anchor first, so after adding anchor a, sum / cnt is the
      // average aVWAP anchored at a.
      let sum = 0, sum2 = 0, cnt = 0, mn = Infinity, mx = -Infinity, amn = Infinity, amx = -Infinity;
      for (let a = i; a >= anchorIdx; a--) {
        const vol = cumVol[i] - (a > 0 ? cumVol[a - 1] : 0);
        if (vol > 0) {
          const v = (cumPV[i] - (a > 0 ? cumPV[a - 1] : 0)) / vol;
          if (v < mn) mn = v;
          if (v > mx) mx = v;
          sum  += v;
          sum2 += (cumPV2[i] - (a > 0 ? cumPV2[a - 1] : 0)) / vol;
          cnt++;
          const m = sum / cnt;
          if (m < amn) amn = m;
          if (m > amx) amx = m;
        }
      }
      avg[i] = cnt ? sum / cnt : NaN;
      avgSd[i] = cnt ? Math.sqrt(Math.max(0, sum2 / cnt - avg[i] * avg[i])) : NaN;
      fanLo[i] = cnt ? mn : NaN;
      fanHi[i] = cnt ? mx : NaN;
      avgFanLo[i] = cnt ? amn : NaN;
      avgFanHi[i] = cnt ? amx : NaN;
    }
    entry._avgTo = Math.max(entry._avgTo, toIdx);
  }

  /** A repeat '<' / 'M' over a profile's anchor (or a ranged one's end):
   * advance it to its next display mode (normal → LVN → both → line-only → wick map → rejection vs acceptance → liquidity → liquidity vs volume;
   * the plain '<' profile skips LVN and line-only);
   * false past the last (the caller removes it). Its aVWAP and other-side lines are recoded to match on render. */
  _cycleProfileMode(entry) {
    // '<' (profile alone) skips connected — that mode is lines only.
    // Liquidity and liquidity vs volume are profile-only — Shift+M's
    // lines end after rejection.
    let next = entry.vpMode + 1;
    // The plain '<' profile skips LVN (the indigo side alone); its 'both'
    // opens purple / orange, a click hiding the indigo side (lvnHidden).
    const plain = !entry.lines && !entry.heat;
    if (plain && next === VP_MODE_LVN) next++;
    if (!entry.lines && next === VP_MODE_CONNECT) next++;
    if (entry.lines && next >= VP_MODE_LIQ) return false;
    if (next >= VP_MODE_COUNT) return false;
    entry.vpMode = next;
    if (plain && next === VP_MODE_BOTH) entry.lvnHidden = false;
    this._renderManualEntry(entry.anchorIdx, entry);
    return true;
  }

  // ── Show/hide a generic anchor-pool kind (e.g. 'avwap_max', 'avwap_min') ──
  // Safe to call before the pool exists (e.g. events haven't loaded yet) —
  // reveal() never touches `visible`, so this sticks across future reveals.

  setKindVisible(key, visible) {
    const pool = this._anchorPools[key];
    if (!pool) return;
    for (const s of pool.series) s.applyOptions({ visible });
  }

  // ── Cleanup ───────────────────────────────────────────────────────────────

  destroy() {
    this._destroyPools();
    this._bars = []; this._cumPV = null; this._cumVol = null;
    this._highs = null; this._lows = null;
  }
}
