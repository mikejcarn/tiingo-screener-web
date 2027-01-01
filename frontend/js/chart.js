/**
 * chart.js — lightweight-charts wrapper
 *
 * Rendering paths:
 *   Static   — pre-computed server values (SMA, etc.) styled via col_styles,
 *              one LineSeries per column, setData on every reveal.
 *   Supertrend — synthetic two-series split: teal when uptrend (lower band),
 *              red when downtrend (upper band). Computed from Supertrend_Direction.
 *   Dynamic  — aVWAP lines (peaks, valleys, QQEMOD) via DynamicVWAPEngine.
 *   Segments — BoS/CHoCH horizontal line segments (genuinely single-price-
 *              level events, no zone to recover).
 *              One pre-allocated LineSeries per event; dirty-checked per bar.
 *   Zones    — OB, FVG, Gap, Liquidity: real filled zone rectangles via a
 *              custom series each (real price height, not a fixed-pixel-
 *              thickness line), each styled distinctly (OB solid, FVG
 *              dashed+midline, Gap hatched, Liquidity a precise line over a
 *              faint touch-tolerance band) — see ob_zone_series.js /
 *              fvg_zone_series.js / gap_zone_series.js /
 *              liquidity_zone_series.js, and ZONE_SERIES below.
 *   Volume   — vp: a real volume-at-price histogram per peak/valley anchor,
 *   Profile    drawn as horizontal bars via its own custom series (see
 *              volume_profile_series.js) — handled separately from
 *              ZONE_SERIES below since its data shape (lo/bs/bins) doesn't
 *              fit the shared high/low/dir zone payload.
 */

import { DynamicVWAPEngine, DIFF_MIN_LENGTH, pulseLevel, pulseSpikeColor } from './avwap_replay.js';
import { buildQqemod } from './qqemod.js';
import { computeLambdaRatio, detectLambdaSide, LAMBDA_COLORS, LAMBDA_BAND_COLORS } from './lambda_ratio.js';
import { FanDist } from './fan_dist.js';
import { PocFan, PocFanPrimitive } from './poc_fan.js';
import { FanDensityPrimitive, pinchStateAt, pinchPair, DENS_BO_MIN_K } from './avwap_density.js';
import { AvwapClusterPrimitive } from './avwap_cluster.js';
import { ZoneMapPrimitive, nextSizeView, ZM_GOLD_VIEW_IDS, zmGoldViewLabel } from './avwap_zones.js';
import { KnotPrimitive } from './avwap_knots.js';
import { OBZoneSeries } from './ob_zone_series.js';
import { FVGZoneSeries } from './fvg_zone_series.js';
import { GapZoneSeries } from './gap_zone_series.js';
import { LiquidityZoneSeries } from './liquidity_zone_series.js';
import { VolumeProfileSeries, RGB_DEFAULT as RGB_VOLUME, RGB_LVN_DEFAULT as RGB_LVN } from './volume_profile_series.js';
import { cssVar, isDark, onThemeChange } from './theme.js';

// Segment types with a real zone (top/bottom bounds) get a custom series that
// draws the actual filled rectangle instead of the flat-line-at-one-price
// hack every segment type used to use — see ob_zone_series.js/fvg_zone_series.js/
// gap_zone_series.js/liquidity_zone_series.js docstrings. bos is genuinely a
// single-price-level line (no second bound at all), so it stays on the plain
// LineSeries path below.
const ZONE_SERIES = { ob: OBZoneSeries, fvg: FVGZoneSeries, gap: GapZoneSeries, liq: LiquidityZoneSeries };

const C_UP   = 'rgba(38,166,154,1)';
const C_DOWN = 'rgba(239,83,80,1)';
// Faded candles (click a candle, toggleFaintAt): the standard teal / red see-through, so indicator drawings
// read through the price action (body, then border and wick).
const C_FAINT = { up: { fill: 'rgba(38,166,154,0.22)', edge: 'rgba(38,166,154,0.7)' },
                  down: { fill: 'rgba(239,83,80,0.22)', edge: 'rgba(239,83,80,0.7)' } };
// Live candle coloring (Shift+K cycles CANDLE_MODES). 'standard' leaves every
// existing color path untouched (plain up/down, candle_colors' tint,
// divergence wicks). The others color the WHOLE candle (border, wick, body)
// so the color reads at any zoom — direction is carried by fill instead:
// filled = up, hollow = down:
//   'sigma'  — close's distance from a reference aVWAP in its σ. Entering the
//              mode anchors that aVWAP at the candle under the mouse (shown
//              as a thin dashed grey line while the mode is on); with the
//              mouse off the chart it falls back to the latest stdev-band /
//              manual anchor. Teal above / red below (bullish / bearish).
//              Fill: opacity 0 → 1 over 0 → CANDLE_SIGMA_OPAQUE σ (1σ), then
//              solid, shading teal / red → neon green / magenta up to
//              CANDLE_SIGMA_NEON σ (2σ), solid neon / magenta beyond. Border
//              and wick: grey within 1σ, teal / red at 1–2σ, neon green /
//              magenta from 2σ.
//              Always filled, whatever the direction. Candles before the
//              anchor stay standard.
//   'relvol' — (one style for every candle: body — fill and border — carries
//              the volume as an opaque orange ramp; only the WICK keeps the
//              up teal / down red, so direction still reads)
//              bar volume / the AVERAGE volume from an anchor to the current
//              bar — relativity within that range only (the candle_colors
//              RelVolume indicator covers the full chart). Anchored like
//              'sigma': the candle under the mouse when entering the mode
//              (mouse off the chart → the anchor in use / latest manual
//              anchor). ratio = bar volume / range average, split at the
//              average: below it the body fades from RGB_CANDLE_VOL_AVG
//              (medium orange, ratio 1) toward RGB_CANDLE_VOL_GREY and
//              transparency (CANDLE_VOL_ALPHA_MIN) as ratio → 0; above it it brightens to full volume orange at
//              CANDLE_RELVOL_FULL×. Black only for a bar with genuinely zero
//              volume. Candles before the anchor stay standard.
const CANDLE_MODES        = ['standard', 'sigma', 'vpsplit', 'pulse', 'reject', 'liqvol', 'qqemod'];   // 'lambda' and 'knots' taken out of the cycle (code kept): add it back to restore
// 'lambda' — pullback quality vs the preceding push, from the anchor
// (lambda_ratio.js): each pullback bar by its (speed ratio, volume ratio)
// quadrant — quiet purple, absorbed teal, thin orange, selling pressure red;
// push bars recessive grey, too-early-to-read pullback bars hollow light
// grey, everything after the anchor's extreme is taken out hollow dark grey.
// Long from a valley anchor, short from a peak (auto; Alt+Shift+K flips).
// Down bars filled solid, up bars at LAMBDA_UP_ALPHA; border / wick opaque.
// The anchor's aVWAP is drawn dashed; pullback bars touching its band (low
// within ½ ATR, no close through it) switch to the bright σ palette — quiet
// aqua, absorbed neon green (the ideal pullback), thin crimson, pressure
// magenta (LAMBDA_BAND_COLORS).
// Sliced (Shift+J): a what-if — each price in the quadrant the bar would
// have had closing there, so the edge inside a candle is the price where the
// pullback flips from slow to fast.
// 'knots' — the Shift+B aVWAP knots (avwap_knots.js) of the fan from the
// anchor, bursts only: a candle is colored when its crossing bar (as its pane
// shows it: vs the largest up to that candle) reaches past the stack-order
// line's size |τ| (at least KNOT_C_TANGLED — near 0 any crossing would):
//   against the structure — a turn through a knot: lime (teal crossings while
//     the fan is stacked for a fall), magenta (red crossings while it's
//     stacked for a rise);
//   with it — continuation through a knot: neon aqua (teal while stacked for
//     a rise), neon red (red while stacked for a fall).
// Every other candle a muted grey outline (so plain teal / red can't be taken
// for a burst).
const KNOT_C_TANGLED = 0.2;
const KNOT_C_TAU_MIN = 10;      // colored from this many bars after the anchor (too few lines for an order before)
const RGB_KNOT_C = { turnUp: '57,255,20', turnDn: '255,0,200', contUp: '0,255,210', contDn: '255,45,45', plainUp: '38,166,154', plainDn: '239,83,80' };
const KNOT_C_BUILD = [0.12, 0.5];          // a bar's crossings short of a burst: fill opacity, none → nearly there
const KNOT_C_SLICE_ATR = 0.1;              // sliced: crossings by price in levels this × ATR(14)…
const KNOT_C_SLICE_FULL = 0.25;            // …a level full strength at this share of the largest bar's weight so far…
const KNOT_C_SLICE_ALPHA = [0.35, 1];      // …its opacity, weak → full…
const C_KNOT_C_SLICE_BG = 'rgba(130,130,130,0.14)';   // …the rest of the candle faint grey
const C_KNOT_C_QUIET = 'rgba(130,130,130,0.55)';
// Shift+B's combo step candles (_knotComboTint): the 'liqvol' coloring,
// lighter so the knot dots read through, and a deeper orange so "both" stands
// apart from the yellow "liquidity only". Classes as LDIV_CLASS_RGB: none,
// liquidity (yellow), volume (grey), both (orange).
const KNOT_COMBO_CANDLE = {
  rgb: [null, '255,220,50', '160,160,160', '255,95,0'],
  alphaMin: 0.15, alphaMax: 0.6, dimMax: 0.2, edge: 0.55, dimEdge: 0.3, noneEdge: 'rgba(90,90,90,0.4)',
};
const LAMBDA_DOWN_ALPHA = 0.9;
const LAMBDA_UP_ALPHA   = 0.45;
const LAMBDA_PUSH_ALPHA = [0.2, 0.5];      // [down, up] push-bar fills — recessive
const C_LAMBDA_VWAP     = 'rgba(200,200,200,0.55)';
// 'pulse' — the volume line style's pulse (avwap_replay.js LINE_STYLES) on the
// candles: body by how far the bar's volume spikes above the bars before it
// (dim orange → orange → white-hot), border by the broad volume level (the
// line's thickness; CANDLE_PULSE_EDGE opacity), wick teal / red for direction.
// From the anchor on; each bar's value looks back past it. No per-price
// values, so sliced (Shift+J) it draws whole.
const CANDLE_PULSE_EDGE = [0.15, 1];
// 'vpsplit' — the Volume Profile's "Both" split on the candles: the close's
// level vs half the range POC's volume — orange (HVN side) above, LVN indigo
// below, opacity rising with distance from that midpoint (CANDLE_SPLIT_ALPHA_MIN
// right at it, opaque at the POC / an untraded level), closes AT the POC
// level yellow (C_CANDLE_POC, the profile line's POC yellow). Border and
// wick in the body's color at one fixed CANDLE_SPLIT_EDGE_ALPHA, so weak
// (faint-bodied) candles stay visible. Profile: anchor → current bar, CANDLE_VP_BINS price levels.
const CANDLE_VP_BINS      = 100;
const CANDLE_SPLIT_ALPHA_MIN = 0.2;
const CANDLE_SPLIT_EDGE_ALPHA = 0.85;
const C_CANDLE_POC        = 'rgba(255,214,0,1)';
// 'reject' — the '<' profile's rejection vs acceptance mode on the candles:
// the close's level D = its share of the range's wick volume − its share of
// all volume (avwap_replay.js DIFF_*, with its rejection-area filter). Only
// rejection is highlighted, as in the profile's bars, and with the same
// emphasis: a level whose bar is long (past DIFF_MIN_LENGTH of the longest)
// ramps from mid grey to pure white and from CANDLE_REJECT_ALPHA_MIN to
// opaque by its length; a short (faded) bar's level stays faint
// (CANDLE_REJECT_FADED_ALPHA, a dim grey); no bar (price held there, or a
// minor cut the filter dropped) a black body (C_REJECT_NONE) with a dim
// grey border, so it can't be mistaken for a faint bar. Border
// and wick in the body's color, at least CANDLE_REJECT_EDGE_ALPHA for a long
// bar. Same anchor-to-current range as 'vpsplit', on CANDLE_REJECT_BINS
// levels (the profile's own); sliced, each price by its own level in a
// CANDLE_SLICE_BINS profile.
const RGB_REJECT_LO          = [120, 120, 120];
const RGB_REJECT_HI          = [255, 255, 255];
const CANDLE_REJECT_ALPHA_MIN = 0.35;
const CANDLE_REJECT_EDGE_ALPHA = 0.8;
const CANDLE_REJECT_FADED_ALPHA = 0.22;
const CANDLE_REJECT_FADED_EDGE_ALPHA = 0.45;
// Shared strength scale (rejStrength): short bars 0 … SHORT_T, long bars LONG_T … 1.
const CANDLE_REJECT_SHORT_T  = 0.25;
const CANDLE_REJECT_LONG_T   = 0.5;
const C_REJECT_NONE          = 'rgb(0,0,0)';
const C_REJECT_NONE_EDGE     = 'rgba(80,80,80,0.7)';
// 'reject' / 'liqvol' levels: CANDLE_REJECT_BINS — the '<' profile's own
// count, so the candles pick up the same levels its bars show.
const CANDLE_REJECT_BINS  = 200;
// 'liqvol' — the '<' profile's liquidity vs volume mode on the candles, by
// the close's level (CANDLE_REJECT_BINS levels, as the profile): orange where
// volume and liquidity both rank high (a defended node), yellow where only
// liquidity does (hidden strength), from CANDLE_LIQVOL_ALPHA_MIN to opaque by
// the bar's length; faded grey where only volume does (up to
// CANDLE_LIQVOL_DIM_MAX); no bar → black body (C_REJECT_NONE). Border
// and wick in the body's color. Sliced, each price by its own level.
const CANDLE_LIQVOL_ALPHA_MIN = 0.3;
const CANDLE_LIQVOL_DIM_MAX   = 0.35;
const CANDLE_LIQVOL_DIM_EDGE  = 0.5;
// 'qqemod' — the candle_colors indicator's QQEMOD coloring (qqemod.js, same
// defaults), computed in the browser over the whole history (it only looks
// back) but colored from the anchor on, or over a ',' range, like the
// others. Filled in
// its teal / red shades (QQE_FILLS by state), border and wick opaque; no
// signal → hollow with the normal up / down border. Sliced (Shift+J): each
// price inside a candle in the state that bar WOULD have had closing there
// (qqemod.js whatIf) — the color edges inside a candle are the prices where
// QQEMOD would have flipped; no-signal prices faint grey (C_QQE_SLICE_NONE),
// the body outlined in the actual close's state; wicks in the opaque shade
// (C_QQE_WICK_NONE for no signal) so they stay visible.
const QQE_FILLS = [null, 'rgba(38,166,154,1)', 'rgba(38,166,154,0.75)', 'rgba(38,166,154,0.5)',
  'rgba(239,83,80,1)', 'rgba(239,83,80,0.75)', 'rgba(239,83,80,0.5)'];
const C_QQE_SLICE_NONE = 'rgba(110,110,110,0.3)';
const C_QQE_WICK_NONE  = 'rgba(160,160,160,0.85)';   // sliced wicks at no-signal prices
// 'sigma' colors, [above, below]: base within CANDLE_SIGMA_NEON σ, extreme from it.
const RGB_SIGMA_BASE      = [[38, 166, 154], [239, 83, 80]];    // teal / red
const RGB_SIGMA_EXTREME   = [[57, 255, 20], [255, 40, 220]];    // neon green / magenta
const CANDLE_SIGMA_OPAQUE = 1;     // fill opacity 0 → 1 over 0 → this many σ
const CANDLE_SIGMA_NEON   = 2;     // fill fully extreme-colored here; border extreme from here
const C_SIGMA_EDGE_NEAR   = 'rgb(120,120,120)';   // border / wick within 1σ
const CANDLE_RELVOL_FULL  = 2.5;
const RGB_CANDLE_VOL_GREY = [95, 95, 95];    // ratio → 0 (quiet bars read neutral)
const RGB_CANDLE_VOL_AVG  = [165, 85, 20];   // ratio 1 — exactly average volume
const CANDLE_VOL_ALPHA_MIN = 0.25;            // body opacity as ratio → 0 (opaque from the average up)
const RGB_CANDLE_VOLUME   = [255, 127, 0];
// Shift+K over a candle more than this many bars from the current anchor
// re-anchors there and restarts the color cycle (at its first colored mode).
const CANDLE_REANCHOR_BARS = 2;
const lerpRgb = (a, b, t) => `rgb(${a.map((x, q) => Math.round(x + (b[q] - x) * t)).join(',')})`;
// 'sigma' fill / border for a σ distance z (also the Shift+N 'dz' mode's).
const sigmaFillOf = z => {
  const side = z >= 0 ? 0 : 1, a = Math.abs(z), base = RGB_SIGMA_BASE[side];
  if (a < CANDLE_SIGMA_OPAQUE) return `rgba(${base.join(',')},${(a / CANDLE_SIGMA_OPAQUE).toFixed(3)})`;
  return lerpRgb(base, RGB_SIGMA_EXTREME[side], Math.min(1, (a - CANDLE_SIGMA_OPAQUE) / (CANDLE_SIGMA_NEON - CANDLE_SIGMA_OPAQUE)));
};
const sigmaEdgeOf = z => {
  const a = Math.abs(z);
  if (a < CANDLE_SIGMA_OPAQUE) return C_SIGMA_EDGE_NEAR;
  return `rgb(${(a < CANDLE_SIGMA_NEON ? RGB_SIGMA_BASE : RGB_SIGMA_EXTREME)[z >= 0 ? 0 : 1].join(',')})`;
};

// Shift+N — candle colorings from the aVWAP fan as a DISTRIBUTION (fan_dist.js):
// at every bar, the values of the aVWAPs anchored at every candle from the
// anchor up to it — where everyone who entered since the anchor is
// positioned, on average. Two distributions at once, one candle:
//   BODY      the weighted (dynamic) distribution — the lines weighted by
//             their rank on the Ctrl+. ranked fan's measure as of the bar
//             before, so the strong lines dominate and the reading moves as
//             lines gain or lose importance. Follows the newest Ctrl+. fan on
//             the chart (its step — crossed volume, volume share, wick
//             measures, liquidity pair, the avg_ ones — and its support / resistance
//             click); without one, crossed volume.
//   BORDER    the full distribution — every line once (the Alt+. fan as a
//   + WICKS   whole, the crowd).
// So a solid body in a grey outline is a reading only the strong lines
// give; matching body and outline is agreement. Same anchoring, ',' ranges,
// undo and Shift+J slicing as Shift+K (Shift+J / Shift+K over a Shift+N
// coloring switch its drawing; Shift+N keeps the current drawing); sliced,
// each price inside the body is filled by the weighted reading and the
// wicks by the full one. Everything is as-of each bar (replay-safe). While
// on, the full median is drawn dashed grey with its 10th / 90th
// percentiles dotted, and the weighted median dashed in the measure's color.
//   'dpos'     position — the price's percentile: teal above the median / red
//              below, from empty (grey outline) at the median to solid at the
//              edge; past the edge (above / below every line) shading to neon
//              green / magenta, fully by DIST_BEYOND_FULL ATR out.
//   'dz'       distance — (price − median) / the distribution's robust σ
//              ((q75 − q25) / 1.349, floored at DIST_SD_FLOOR_ATR × ATR), in
//              the 'sigma' mode's palette (1σ solid, 2σ neon / magenta).
//   'dsqueeze' compression — the width of the densest core (the narrowest
//              band holding half the weight, in ATR) against its own history:
//              bottom DIST_SQ_RANK → squeeze, violet, stronger the tighter;
//              within DIST_SQ_RELEASE bars after a squeeze with the width
//              growing → release, neon green / magenta by the close vs the
//              core's middle; else growing by more than DIST_SQ_CHANGE over
//              DIST_SQ_LOOK bars → expanding (teal / red by the close vs the
//              core's middle), shrinking → coiling (grey-violet), else faint
//              grey. The weighted core's edges drawn dotted violet. A violet
//              body in a grey outline: the strong lines agree before the crowd
//              does. No slicing.
//   'dtouch'   line interaction — body: what the bar did at the strongest of
//              the top DIST_TOUCH_TOP lines by the measure it touched (support
//              held teal, resistance held red, broke up neon green, broke down
//              magenta, fainter for lower ranks; touched none → hollow); those
//              lines drawn thin in the measure's color. Border: the same at the
//              full median (grey where untouched). No slicing.
//   'ddense'   crossing density — the share of the distribution the candle's
//              range covers, as a percentile of its own history: orange
//              (dense — a crowd of fair values, a balance area) above the
//              middle, indigo (sparse — empty space, where price moves fast)
//              below. Sliced: each price by the density there.
//   'dsplit'   crowd vs strong — the two medians against each other. Body:
//              above both medians teal, below both red (stronger the further
//              past the nearer one, in the full spread), between them amber,
//              stronger the wider the gap (contested: the crowd and the strong
//              lines disagree, and price sits in the disagreement). Border:
//              which median is higher — teal when the weighted one is above
//              the full one (the important lines sit over the crowd), red
//              below. Sliced: per price.
//   'danchor'  first in the cycle: only the anchor candle's own σ-space POC
//              line (poc_fan.js, view 'anchor'), in yellow, with its 70% value
//              area. A click adds the 100 / 25 / 10% areas (_pocMore) and back.
//   'dhist'    the same line with every POC it had before (view 'hist'). A
//              click carries those on to the current bar (_pocMore) and back.
//   'dpoc'     (out of the cycle) the POC fan (poc_fan.js):
//              candles stay standard (the anchor's is yellow); the σ-space POC
//              line of every candle from the anchor on is drawn instead.
//   'dpicks'   (out of the cycle) the same fan's average POC from each key candle (poc_fan.js
//              picks): highest high red, lowest low teal, the anchor yellow.
//              A click on it adds their fans (_pocPickFans) and back.
// The other modes above are out of the cycle for now (their code is kept):
// add them back to DIST_MODES to restore them.
const C_UP_DOWN_PICK    = { max: 'rgba(239,83,80,1)', min: 'rgba(38,166,154,1)' };
const C_PINCH_CANDLE = { hi: 'rgba(255,0,255,1)', lo: 'rgba(57,255,20,1)' };   // Alt+H pinch's live extremes: magenta top, neon bottom   // Shift+H pinch's live extremes: magenta top, neon bottom
const DENS_PAIR_RGB = { hi: '239,83,80', lo: '38,166,154' };   // Alt+H high / low pair: red top, teal bottom
const DENS_REANCHOR_BARS = 2;
const AVC_STEPS = ['members', 'va', 'ldiv', 'curve', 'tension'];   // ('dual' out of the cycle; its code kept)   // Shift+A presses over its anchor: then removed ('zones' is a click on 'members')
const ZM_LEVEL_STEPS = 2;   // Shift+D size step: Shift+click level widths (avwap_zones.js ZM_LEVEL_ATR), then back
const ZM_STEPS  = ['gold', 'size', 'pinch', 'tape', 'confl'];   // ('osc' out of the cycle; its code kept)   // ('persist' is a click on 'tape')   // Shift+D (avwap_zones.js), likewise
const KNOT_STEPS = ['knots', 'combo', 'gold'];   // Shift+B (avwap_knots.js): its presses over its anchor, then removed
// Shift+H presses over a pinch's candle step its volume profile through these
// (avwap_density.js _pinchVpBar): orange; purple / orange (the '<' profile's
// 'both'); its orange side alone (no indigo bars); liquidity vs volume
// (the '<' profile's 7th mode, LDIV_*). One more press removes the pinch.
const DENS_PINCH_VP_MODES = ['vol', 'dual', 'hvn', 'ldiv'];
// Shift+click on a pinch (widenPinchZoneAt): its density POCs widened into
// zones this many steps (avwap_density.js DENS_ZONE_ATR), then back.
const DENS_PINCH_ZONE_STEPS = 3;
const DENS_SWING_ATR    = 4;     // Shift+H: a swing needs a reversal of 4 × ATR(14) to count (ZigZag; a 10-bar pivot window was too small)   // Alt+H this close to a profile's candle steps it instead of adding one
const DIST_MODES        = ['standard', 'danchor', 'dhist', 'dpinch'];
// 'dpinch' — the Shift+H pinch breakout read as a candle coloring: each bar
// judged as if a pinch had been made from the anchor, as of that bar (its own
// extremes, volume POC, density POCs and mound — avwap_density.js
// pinchStateAt; nothing after it). Breakout (the orange-only step's marker:
// setup, both density POC lines colored its way, touching none of the three
// POCs, the first such candle) bright neon green / magenta; holding away
// (each candle after it still clear of all three POCs on that side) the same
// fainter; coiled (the three POCs in one mound, no breakout) dim amber;
// otherwise dark grey. Sliced: each price by where it sits against the three
// POCs — past all of them neon / magenta, between them amber — stronger with
// the setup in place.
const RGB_PINCH_COIL    = [255, 176, 0];
const PINCH_TONE_K      = { bo: 1, hold: 0.4, coil: 0.45, none: 0.12 };   // + 'dpos', 'dz', 'dsqueeze', 'dtouch', 'ddense', 'dsplit'
const DIST_MEASURE_LABEL = { vol: 'crossed vol', volfrac: 'vol share', wick: 'wick−body', wickfrac: 'wick share', liq: 'crossed liq', liqfrac: 'liq share' };
const DIST_MEASURE_RGB  = { vol: RGB_VOLUME.split(',').map(Number), volfrac: RGB_VOLUME.split(',').map(Number), wick: [196, 192, 184], wickfrac: [160, 160, 160], liq: [90, 170, 255], liqfrac: [90, 170, 255] };
const DIST_BEYOND_FULL  = 1;
const DIST_SD_FLOOR_ATR = 0.1;
const DIST_SQ_RANK      = 0.25;
const DIST_SQ_RELEASE   = 3;
const DIST_SQ_LOOK      = 3;
const DIST_SQ_CHANGE    = 0.05;
const DIST_SQ_FAST      = 0.5;    // relative width change for full expanding / coiling strength
const DIST_SPLIT_FULL   = 1;      // 'dsplit': gap between the medians (ATR) / distance past both (full σ) for full strength
const DIST_EDGE_MIN     = 0.35;   // outline opacity at strength 0 (grey) — still visible
const RGB_DIST_SQUEEZE  = [170, 80, 255];
const RGB_DIST_COIL     = [140, 120, 170];
const RGB_DIST_SPLIT    = [255, 190, 40];
const RGB_DIST_GREY     = [130, 130, 130];
const RGB_VOLUME_ARR    = RGB_VOLUME.split(',').map(Number);
const RGB_LVN_ARR       = RGB_LVN.split(',').map(Number);
const C_DIST_MEDIAN     = 'rgba(200,200,200,0.6)';
const C_DIST_BAND       = 'rgba(200,200,200,0.35)';
const C_DIST_CORE       = 'rgba(170,80,255,0.6)';

// Sliced candle coloring (Shift+J): the same modes as Shift+K, but each
// candle is drawn as a conventional body box (open → close, body width) and
// thin wicks (CANDLE_SLICE_WICK_MIN..MAX px), both colored one pixel row at
// a time by that exact price's value in the mode (σ: the price's distance
// from the bar's aVWAP; HVN / LVN split: that price level's value
// in a finer, CANDLE_SLICE_BINS-level profile). The library's own candle is
// fully transparent there. 'relvol' has no per-price breakdown, so sliced it
// becomes the plain Volume Profile instead: each price's level in the same
// CANDLE_SLICE_BINS profile of the range (anchor → end), volume orange,
// opacity CANDLE_SLICE_VP_ALPHA_MIN at an untraded level rising linearly to
// opaque at the POC — the normal profile mode drawn inside the candles,
// alongside the HVN / LVN split ('vpsplit') of the same profile. 'reject'
// colors each price by its own rejection vs acceptance level likewise.
const CANDLE_SLICE_BINS     = 300;
const CANDLE_SLICE_VP_ALPHA_MIN = 0.1;
const CANDLE_SLICE_WICK_MIN = 1;
const CANDLE_SLICE_WICK_MAX = 2;

/** lightweight-charts' own candle body width (optimalCandlestickWidth), CSS px. */
function _candleBodyWidth(barSpacing, pr) {
  if (barSpacing >= 2.5 && barSpacing <= 4) return Math.floor(3 * pr) / pr;
  const coeff = 1 - 0.2 * Math.atan(Math.max(4, barSpacing) - 4) / (Math.PI * 0.5);
  return Math.max(Math.floor(pr), Math.min(Math.floor(barSpacing * coeff * pr), Math.floor(barSpacing * pr))) / pr;
}

// Candle styles (chosen in the indicator menu: Candles ⚙ — ind_toggles.js —
// remembered): how each bar is
// DRAWN, separate from the Shift+K coloring, which still applies on top.
// 'standard' is the plain candlestick series. 'equivol' (candlevolume): each
// candle's width within its slot grows with its volume against the trailing
// EQV_AVG_N-bar average — EQV_W_MIN of the slot at no volume, EQV_W_AVG at the
// average, EQV_W_MAX (nearly touching its neighbours) from EQV_W_FULL× on —
// so heavy days are physically wide and quiet days thin. One bar stays one
// slot, so aVWAPs, profiles and replay line up as before. Drawn by
// CandleStylePrimitive from the bars' own colors; the series underneath is
// kept (scaling, crosshair, hit tests) but drawn transparent.
export const CANDLE_STYLES = [
  { id: 'standard', label: 'Standard', desc: 'Plain candlesticks' },
  { id: 'tri',      label: 'Cost basis', desc: "Candles built around each bar's cost basis, (high + low + close) / 3 — the price it feeds into every aVWAP — rather than its open and close. A click on a candle steps its views: diamonds (two triangles sharing a base on the cost basis, tipped at the open and the close, a wick line to the high and low) → diamonds, faded → pins (a thin wick, a thick stroke from the close to the cost basis, and a dot at the close, teal / red by close vs cost basis, stronger on heavy volume) → profiles over time (each day's modelled path played out across its slot, open at the left, close at the right, shaded back to its cost basis by its own volume profile) → its faded view → the fish (a head from the cost basis to the extreme it moved toward, a tail fin for the failed counter-push, a crossbar at the close, serifs on a close beyond yesterday's range, ligatures for contained days, bubbles on gap days) → fish, faded → candle profiles (each candle as its own estimated volume profile over its range, from its OHLC and cost basis) → candle profiles, faded" },
  { id: 'wavecb',   label: 'Wave + cost basis', desc: "Each bar as one smooth wave — a single cubic turning exactly at the high and the low, from the open on the slot's left edge to the close on its right — with a dot where it crosses its cost-basis level, sized by the day's volume — (high + low + close) / 3, the price it feeds into every aVWAP — teal on an up day, red on a down day" },
  { id: 'mono',     label: 'Monochrome', desc: "Classic price bars in one neutral grey, so colored indicators stand out on top — no teal / red anywhere (Shift+K colorings don't apply). A click on a candle steps its views: hollow candles (up days a see-through fill, down days an outline) → the cost-basis diamonds (up days a see-through fill, down days an outline) → an OHLC path (Wave's tape in one even grey: open → nearer extreme → a pause at the cost basis → the other → close) → its faded version → the wave with its cost-basis dot (up days' dots filled, down days' rings) → modelled tape stream (Wave's modelled tape as one continuous grey ribbon, thick where the volume sat) → its faded version, to sit under colored indicators → pins (Cost basis's pins in grey: close ↔ cost basis, the dot filled above it, a ring below) → a close line over faint high–low sticks → OHLC bars (a stick from high to low, a tick left at the open and right at the close) → OHLCV bars (the OHLC bars, each stick thicker and brighter the more volume the day traded against its 50-bar average)." },
  { id: 'ribbon2',  label: 'Ribbon', desc: "No separate candles; smooth layers: a glow for the high–low range (brightest at the high and low), a cloud between the close and the cost basis (teal where the close is above it, red below), and a dot at each close. Click it to step its view: stems (the default — no grey curves: each day's wick a teal / red line straight up and down from its ring, and the cost-basis line running through every wick; all at one strength, volume in the ring size only) → lines (monochrome — thin grey high / low curves, the cost-basis line in faded grey-white, thicker on heavier days, and a dot at each close, filled when the close is above the cost basis and a ring when below, no cloud; dot strength and size by volume) → plain (monochrome: grey glow, a faint white line through the closes, dots sized by volume, filled when the close is above the cost basis and a ring when below, and at each close a white circle reaching its cost basis) → zones (a range-trading picture: the glow's upper half a teal overbought zone, its lower half a red oversold zone; the inner close–cost-basis ribbon and the dots in the color of the zone the close leans into, grey at mid-range; dot size by volume)" },
];
const CANDLE_STYLE_IDS = CANDLE_STYLES.map(s => s.id);
// Standard's click views (a plain click on a candle steps them, remembered):
// the normal-candle set — plain and faded each, for the standard candles,
// equivolume and new territory. Equivolume and new territory are drawn as
// their own styles internally (_candleStyle) but live here, not in the
// Shift+L / menu list.
const NORMAL_STYLES = [
  { id: 'equivol',  label: 'Equivolume', desc: "Candlevolume: each candle's width shows its volume against the 50-bar average before it — thin when quiet, about half a slot at the average, nearly touching its neighbours at 2× and above — with a volume-orange box across each body at its cost-basis level, (high + low + close) / 3, taller the heavier the day" },
  { id: 'terr',     label: 'New territory', desc: "Each candle bright where it reached prices outside the previous bar's range, dim where it only revisited them — exploring (imbalance) vs rotating (balance) — with an orange box at each candle's cost-basis level, (high + low + close) / 3, taller on heavier days" },
];
const NORMAL_SET = [
  { style: 'standard', faint: false, label: 'plain' },
  { style: 'standard', faint: true,  label: 'plain, faded' },
  { style: 'cbox',     faint: false, label: 'cost basis' },
  { style: 'cbox',     faint: true,  label: 'cost basis, faded' },
  { style: 'equivol',  faint: false, label: 'equivolume' },
  { style: 'equivol',  faint: true,  label: 'equivolume, faded' },
  { style: 'terr',     faint: false, label: 'new territory' },
  { style: 'terr',     faint: true,  label: 'new territory, faded' },
];
const NORMAL_VIEW_KEY = 'chartNormalView';
// The Cost basis style's click views: the diamonds ('ctri', the first),
// profiles over time ('vpt'), the fish ('tri') and the candle profiles ('vpc')
// — the others drawn as their own styles internally — each plain or faded.
const COST_STYLES = [
  { id: 'vpt',      label: 'Profiles over time', desc: "The candle profile's model played out in time across each candle's slot: the open at the left edge, the close at the right, a line through the modelled path whose speed and thickness follow where the volume traded — slow and thick where the day did its business, quick and thin through rejected wick tips, flat full-thickness stubs for the open and close auctions; one shape that swells where the profile puts volume (thickest at the most-traded prices), swinging around its cost basis — the space between the path and the day's average traded price shaded, so the shading's straight edge is the cost basis" },
  { id: 'vpc',      label: 'Candle profiles', desc: "Each candle as its own estimated volume distribution over its high–low range: where the day's volume most likely traded, modelled from its OHLCV — the bar's path (weighted by how often each price was passed, wick tips thinning out), auction volume at the open and close, and its volume-weighted average held exactly at the cost basis, drawn as a soft symmetric distribution around the candle's centre — wider on heavier-volume days, one even fill whose width alone means volume, the body (open to close) a lighter tone of it, its peak (point of control) a solid line; the wicks weighted as round trips that thin out at their tips; teal / red by the day" },
  { id: 'ctri',     label: 'Cost triangles', desc: "The candle centred on its cost-basis level, (high + low + close) / 3 — the price each bar feeds into every aVWAP: the wick a line, the body two triangles sharing a base on that level, one tipped at the open, one at the close (the widest point marks the level); teal on an up day, red on a down day" },
];
const COST_SET = [
  { style: 'ctri', faint: false, label: 'diamonds' },
  { style: 'ctri', faint: true,  label: 'diamonds, faded' },
  { style: 'cpins', faint: false, label: 'pins — a thin wick, a thick stroke close ↔ cost basis, a dot at the close' },
  { style: 'vpt',  faint: false, label: 'profiles over time' },
  { style: 'vpt',  faint: true,  label: 'profiles over time, faded' },
  { style: 'tri',  faint: false, label: 'fish' },
  { style: 'tri',  faint: true,  label: 'fish, faded' },
  { style: 'vpc',  faint: false, label: 'candle profiles' },
  { style: 'vpc',  faint: true,  label: 'candle profiles, faded' },
];
// Profiles over time ('vpt'): the candle profile's own model unfolded across
// the slot as one shape in time — left edge the open, right edge the close,
// following the modelled path (open → the nearer extreme → the other →
// close). Everything the profile says is in that one shape:
//   volume at price — the shape swells where the profile is heavy and thins
//     to a hairline at the wick tips (its thickness the profile's weight per
//     pass); left to right is a volume clock, not a time clock — equal
//     distance is equal volume traded — so it lingers where the day did its
//     business;
//   the auctions — flat, full-thickness stubs at the open and close;
//   the cost basis — the day's average traded price, the distribution's
//     balance point (not its most-traded price: that's where the shape is
//     thickest) — the axis the shape swings around: the space between the
//     path and the cost basis is shaded by the day's own volume profile —
//     brightest at its most-traded prices, faint where trading was thin —
//     a volume profile played out over the day, clipped exactly to the path.
//     On the volume clock the cost basis is exactly the line's average
//     height, so the shading above and below it has equal area.
// Collapsed sideways, it adds up to the candle profile.
const VPT_THICK = [1, 7, 0.45];   // the shape's full thickness: at least, at most, else this share of the slot (× the day's volume, as VPC_VOL)
const VPT_ALPHA = 0.8;            // the shape's strength (one even tone)
const VPT_FILL_ALPHA = 0.58;     // the balance fill between the path and the cost basis, at the profile's heaviest prices
const VPT_CORNER = 9;             // the fill's corners at the open and close ends rounded this much (px)
const VPT_FILL_GAMMA = 1.8;       // contrast: the profile's weight raised to this, so heavy prices stand out from thin ones
const VPT_FILL_FLOOR = 0.04;      // the fill at the thinnest-traded prices, as a share of its strength at the profile's peak
// Candle profiles ('vpc'): each candle drawn as its own estimated volume
// distribution over its high–low range, in VPC_BINS_PX-tall bins (VPC_BINS
// at most). Daily bars don't say where in the range the volume traded, so
// it's modelled from the OHLCV with no shape knobs:
//   1. the path (open → the nearer extreme → the other → close, as on the
//      tape): each price weighted by how many legs pass it — a wick a round
//      trip, two passes — thinning to nothing toward each extreme (VPC_TIP),
//      where price only touched and turned;
//   2. the auctions: fixed shares of the day's volume at the open and the
//      close prices (VPC_AUCT_*), the close the most-traded single print;
//   3. the cost basis as a constraint: the path's share tilted (the least
//      change, an exponential reweighting) until the whole distribution's
//      volume-weighted average equals (H + L + C) / 3 — the price the bar
//      feeds every aVWAP — so candles and aVWAPs agree.
// Drawn mirrored about the candle's centre (a violin): the widest VPC_W of
// the slot × the day's volume against its 50-bar average (VPC_VOL_*), a soft
// fill with no outline — the body (open to close) a lighter tone of it — the
// peak (its point of control) a solid line; teal / red by the day.
const VPC_BINS_PX = 2;
const VPC_BINS = 24;
const VPC_AUCT_OPEN = 0.04;      // the share of the day's volume traded at the open price (the opening auction and first prints) …
const VPC_AUCT_CLOSE = 0.08;     // … and at the close (the closing auction — commonly 5–10% of a US stock's day)
const VPC_AUCT_SD = 0.03;        // each spread over a narrow band, this share of the range (at least one bin)
const VPC_W = 0.9;
const VPC_VOL = [0.35, 1];      // the widest bin's width (× VPC_W): quiet → heavy …
const VPC_VOL_LO = 0.5, VPC_VOL_HI = 2;   // … over this relative volume
const VPC_ALPHA = 0.45;          // the distribution's fill, one strength (no outline) …
const VPC_BODY_TONE = 0.14;      // … its body, open to close, lifted this much toward white (black on the light theme)
const VPC_TIP = 0.15;            // the path's weight tapers to nothing over this share of the range at each extreme
const VPC_POC_ALPHA = 1;
// The Monochrome style's click views (a click on a candle steps them).
const MONO_SET = [
  { view: 'hollow', label: 'hollow candles' },
  { view: 'diamond', label: 'cost-basis diamonds' },
  { view: 'path',   label: 'OHLC path' },
  { view: 'path',   faint: true, label: 'OHLC path, faded' },
  { view: 'wave',   label: 'wave + cost-basis dot' },
  { view: 'stream', label: 'modelled tape stream' },
  { view: 'stream', faint: true, label: 'modelled tape stream, faded' },
  { view: 'pins',   label: 'pins — close ↔ cost basis, dot filled above it / a ring below' },
  { view: 'line',   label: 'close line' },
  { view: 'ohlc',   label: 'OHLC bars' },
  { view: 'vol',    label: 'OHLCV bars' },
];
const MONO_DARK  = '200,200,200';   // the one grey (dark theme)
const MONO_LIGHT = '60,60,60';      // … light theme
const MONO_ALPHA = 0.85;
const MONO_HOLLOW_EDGE = 0.6;     // hollow candles: wick and outline strength (1 px lines; dimmer reads finer)
const MONO_LINE_THIN = 1;         // the diamonds view: wick and outline width (px; the colored diamonds use CTRI_WICK_W)
const MONO_DIAMOND_EDGE = 0.7;     // the cost-basis diamonds view: outline and wick strength (was 0.5: too dim and soft)
const RIB5_MONO_RING = 1.5;      // Monochrome pins: a bearish dot's ring width (px)
const MONO_STREAM_FAINT = 0.35;   // the faded modelled tape stream: its grey's strength (to sit under colored indicators)
const MONO_DIAMOND_FILL = 0.17;    // … and the up days' fill
const MONO_FILL_ALPHA = 0.3;       // hollow candles: the up days' fill (see-through, so colored indicators read through it)
const MONO_TICK  = 0.38;            // OHLC ticks: share of the slot …
const MONO_TICK_PX = [1.5, 7];      // … held here (px)
const MONO_RANGE_ALPHA = 0.5;       // the close-line view's high–low sticks (was 0.28: too faint)
const MONO_LINE_W = 1.5;            // … and its line
const MONO_VOL_W  = [1, 3.5];       // OHLCV: stick width (px), quiet → heavy
const MONO_VOL_ALPHA = [0.35, 1];   // … and strength
const MONO_VOL_LO = 0.5, MONO_VOL_HI = 2;   // relative volume mapped onto those ranges
const DRAW_STYLE_IDS = [...CANDLE_STYLE_IDS, ...NORMAL_STYLES.map(s => s.id), ...COST_STYLES.map(s => s.id)];
const CANDLE_STYLE_KEY = 'chartCandleStyle';
const RIBBON_VIEW_KEY  = 'chartRibbonView';    // its click view: 'stems' (default) → 'lines' → 'plain' → 'color'
const EQV_AVG_N  = 50;
const EQV_W_MIN  = 0.12;
const EQV_W_AVG  = 0.55;
const EQV_W_MAX  = 0.96;
const EQV_W_FULL = 2;
const C_CLEAR = 'rgba(0,0,0,0)';
// 'tri': each wick a triangle TRI_BASE of the slot wide at its base (the
// high / low), tip on the body's end; the body a line TRI_BODY of the slot
// wide (held to TRI_BODY_PX), open to close.
const TRI_BASE    = 0.7;
const TRI_BODY    = 0.17;
const TRI_BODY_PX = [2.5, 6];
const TRI_BODY_R  = 1.2;   // the refined views' body: corners just eased (no round cap, which knotted where a wick leaves it)…
const TRI_NECK    = 0.9;   // …and where a wick leaves it, a fillet tapering to the wick's width over this × the body's width
const TRI_ROUND   = 0.6;   // the wedges' domed ends: corners dropped this × the half-base (≤ 45% of the wedge)
const TRI_SOFT    = 0.35;
// Triangles' click views (_triView, a click on a candle; remembered),
// cumulative — 0 the original; 1 the reach (the wick ahead of the move) a thin
// line ending in a dot, the base (the wick behind it) the filled domed
// wedge; 2 + the base's width by how meaningful its wick is (its share of the
// bar's range, full width at TRI_SIG_FULL); 3 + wicks under TRI_MIN_SHARE of
// the range a plain thin line; 4 + a round-ended crossbar at the close, wider than any balloon.
const TRI_VIEW_KEY   = 'chartTriView';
const TRI_ORDER      = [10];   // the fish with gap bubbles — the only view now (the tilt, diacritic and font-weight views were removed; views 0 – 8 remain as steps in the code)   // gap days tilted (9) or as bubbles (10), one weight; then font weights (7, tilted) — 11 (a diacritic, clashed with the fin) kept in code, out of the cycle   // the fish with everything (italic gap days, ligature groups) in one weight ↔ in font weights by volume   // the click order: the fish (with serifs) in one weight ↔ in font weights by volume; views 0 – 6 (the original and the steps toward these) kept in code, out of the cycle
// Views 6 / 7 — the candle font: 6 the fish in three weights by the day's
// volume against its 50-bar average (light under TRI_W_LIGHT×, bold from
// TRI_W_BOLD×), TRI_WEIGHTS scaling the stem, tail, crossbar and dot and
// TRI_HEADS the head; 7 + serifs — short flicks at the crossbar's ends, in
// against the breakout's direction (swept back, like fins), when the close is beyond the previous bar's high
// (or low), TRI_SERIF_PX long.
const TRI_W_LIGHT    = 0.8;
const TRI_W_BOLD     = 1.5;
const TRI_WEIGHTS    = { light: 0.6, regular: 1, bold: 1.75 };
const TRI_HEADS      = { light: 0.85, regular: 1, bold: 1.15 };
const TRI_SERIF_PX   = 4;
const TRI_VIEWS      = 12;   // (10 / 11: 9 with its gap days marked by bubbles / a diacritic instead of the tilt)
const TRI_BUBBLE_PX  = [1, 2.6];     // view 10: the bubbles' radii, largest next to the fish, shrinking away from it…
const TRI_BUBBLE_GAP = 7;            // …one per this many px of the gap (2 – TRI_BUBBLE_MAX of them)
const TRI_BUBBLE_MAX = 6;
const TRI_BUBBLE_OFF = 3;            // the first bubble's gap past the glyph's high / low (px)…
const TRI_BUBBLE_STEP = 6;           // …and between bubbles
const TRI_FADE_ALPHA = 0.4;    // faded fish (a click): the whole glyph at this one strength
const TRI_GAP_SHARE  = 0.5;    // a gap: an open at least this × the previous bar's range from its close (marked by bubbles)
const TRI_LIG_SCALE  = 0.65;   // an inside day's glyph this narrow…
const TRI_LIG_SHIFT  = 0.22;   // …and nudged this × the slot toward its group's anchor
const TRI_LIG_MAX    = 8;      // a ligature chain at most this many days   // (8: the fish with serifs, one weight — 7 without the volume weights)   // (5: + the weight from the bar's cost basis out to its extreme, and the dot filled when its failed probe stayed shy of the previous bar's cost basis, hollow when it crossed it)
const TRI_SIG_FULL   = 0.5;
const TRI_SIG_MIN    = 0.25;   // the base's width floor (× the full half-base)
const TRI_MIN_SHARE  = 0.2;
const TRI_CAP_PX     = 1.5;    // the other wick's line…
const TRI_DOT_PX     = [2.5, 5];     // …and the dot at its end (radius, fullHalf × TRI_DOT)
const TRI_DOT        = 0.5;
// views 5 +: the tail's fin instead of a dot — TRI_FIN_W of the half-base
// wide each side (held to TRI_FIN_PX), TRI_FIN_H × that tall, the fork's
// notch TRI_FIN_FORK of the way in; filled when the winners held firm (the
// failed probe shy of yesterday's cost basis), outlined when it crossed it.
const TRI_FIN_W      = 0.6;
const TRI_FIN_PX     = [3, 8];
const TRI_FIN_H      = 1.3;
const TRI_FIN_FORK   = 0.4;
const TRI_FIN_HEAVY  = 1.2;   // a heavy fin (the whole forked shape) this much bigger; a light one a plain solid triangle
const TRI_FIN_JOIN   = 0.6;   // the tail line runs into the fin to this share of its height (so they connect)
const TRI_CLOSE_PX   = 2.5;    // the close crossbar: this thick, round-ended…
const TRI_CLOSE_OVER = 3;      // …reaching this far (px) past the widest a balloon can be, each side
// 'terr': the part of each
// candle inside the previous bar's range with its fill at TERR_DIM opacity,
// its border at TERR_EDGE and its wick faint (TERR_WICK_DIM); beyond that
// range, solid, the wick bold (TERR_WICK_NEW px).
const TERR_EDGE = 0.8;    // …its border, so the candle stays clear
const TERR_DIM  = 0.22;   // the revisited part's body fill
const TERR_WICK_DIM = 0.65;  // …and its wick, faint: ground already covered
const TERR_WICK_NEW = 3;     // the wick beyond the previous bar's range: bold (px) — price discovery
// …and each bar's cost-basis level, (H + L + C) / 3 (its estimated average
// price — not the most-traded price, which daily bars can't show): a
// volume-orange tick, edged in dark (TERR_CB_EDGE) so it reads over the bodies,
// across the candle's body, TERR_CB_ALPHA,
// a box TERR_CB_PX tall by volume; it
// sits just inside the candle's border (never across it), its dark edge only
// above and below it.
const TERR_CB_ALPHA = 1;
const TERR_CB_EDGE  = 'rgba(0,0,0,0.75)';   // the tick's 1 px dark edge
// The tick is a box centred on the level, its height by the volume ratio
// (0.5 … 2× the 50-bar average, eased RIB3_VOL_EASE): TERR_CB_PX [quiet, heavy].
const TERR_CB_PX    = [2, 16];
const TERR_CB_FAINT = 0.35;   // its strength while the candles are faded (a click on a candle)
// 'ctri': the two body triangles' shared base, CTRI_BASE of the slot wide, on
// the bar's (H + L + C) / 3.
const CTRI_BASE    = 0.75;
const CTRI_WICK_W  = 1;      // its wick line's width (px), and the body's border — 1 px on a snapped centre: crisp and sleek (was 1.5, 2.5)
// 'wave': one cubic per bar (_waveTurns), WAVE_SAMPLES points along it,
// drawn as a thin line (WAVE_THIN of the slot, held to WAVE_THIN_PX) so the
// curve's movement reads clearly.
const WAVE_THIN    = 0.08;
const WAVE_THIN_PX = [1.2, 2.5];
const WAVE_SAMPLES = 24;
// 'wavecb': the wave plus a dot where it crosses the bar's (H + L + C) / 3,
// in the bar's color, sized by the day's volume: WAVECB_R [quiet, heavy] of
// the slot in radius as the volume ratio runs RIB3_VOL_LO … RIB3_VOL_HI ×
// its 50-bar average (eased RIB3_VOL_EASE), held to WAVECB_R_PX.
const WAVECB_R    = [0.05, 0.24];
const WAVECB_R_PX = [1.5, 8];
// Wave + cost basis's click views (a click on a candle steps them; reset on
// each page load): the curve, the curve faded, the tape (straight legs with a
// pause at the cost basis), the tape faded.
const WAVE_SET = [
  { lines: false, faint: false, label: 'curves' },
  { lines: false, faint: true,  label: 'curves, faded' },
  { lines: true,  faint: false, label: 'tape — a simulated lower-timeframe path: open → nearer extreme → cost basis (a pause there) → other extreme → close' },
  { lines: true,  faint: true,  label: 'tape, faded' },
  { lines: true,  faint: false, model: true, label: 'modelled tape — the day\'s path on a volume clock as one filled shape, swelling where the volume sat, pinching thin through thin prices' },
  { lines: true,  faint: true,  model: true, label: 'modelled tape, faded' },
];
// Wave's tape views: each bar a path of straight legs across its slot —
// open → the extreme nearer the open → the cost basis, (H + L + C) / 3,
// where it pauses (a flat run: the day's trading building its average,
// longer and thicker the heavier the day) → the other extreme → the close —
// each leg's width in the slot by how far it travels (one steady speed),
// so the time spent reads as in a lower-timeframe tape.
const WAVEL_DWELL    = [0.12, 0.42];  // the pause: this share of the slot, quiet → heavy (2× the 50-bar average)
const WAVEL_W_PX     = [1.2, 2];      // the legs' width…
const WAVEL_DWELL_PX = [1.6, 4];      // …and the pause's, quiet → heavy
// The modelled tape (WAVE_SET 'model'): the candle-profile model (_vpcModel)
// on a volume clock — left to right equal volume traded, so it lingers where
// the day's volume sat and its average height is the cost basis — drawn as
// one continuous ribbon over the whole chart: each day's path, eased across
// the gap into the next day's open, its thickness the chop the trading made
// at each price — two-sided trade rotating around value, as an intraday tape
// does — VMT_BAND of the range × that price's weight in the profile: swelling
// where the most volume traded, narrowing through thin prices (one-way
// moves), flowing through day boundaries. Symmetric about the path, so the
// averages hold.
const VMT_BAND = 0.3;         // the band's height at the profile's heaviest price, as a share of the day's range
const VMT_BAND_EASE = 1.7;    // it follows the profile's weight raised to this (so it swells in the heavy zone and pinches fast outside it)
const VMT_GAP = 0.2;          // each day's path takes the slot less this share; the stream eases across the rest to the next open
const VMT_BLEND = 4;          // the color blend at each day boundary (px)
const VMT_STEP = 1.5;         // sample spacing along the path (px)
const VMT_PATH_SOFT = 0.8;    // the path's corners softened by a Gaussian this many px wide (for the eye only)
const VMT_BAND_SOFT = 3;      // the ribbon's thickness eased along the stream over this many px, so it swells and narrows fluidly
const VMT_SPINE = 1;          // a thin spine of the same fill along the path (px), so thin, steep stretches stay visible
const VMT_ALPHA = 0.7;
const VMT_FAINT = 0.3;        // Wave's faded modelled tape: the whole shape's strength × this        // the whole shape's strength
// 'ribbon2': every series smoothed (monotone cubic through the bar centres,
// RIB2_SAMPLES points per bar gap); the range as RIB2_GLOW_LAYERS rings from
// the cost basis out to the high / low, ring g of N at RIB2_GLOW_ALPHA · g / N
// of RIB2_GLOW_RGB (faint at the cost basis, brightest at the range's edge,
// where neighbouring days' highs and lows meet); the close–cost-basis
// cloud at RIB2_CLOUD_ALPHA; each close a dot in RIB2_CLOSE, RIB2_DOT of the
// slot in radius, held to RIB2_DOT_PX.
const RIB2_SAMPLES     = 8;
const RIB2_GLOW_LAYERS = 5;
const RIB2_GLOW_ALPHA  = 0.26;
const RIB2_GLOW_RGB    = '170,180,200';
const RIB2_CLOUD_ALPHA = 0.42;
const RIB2_CLOSE       = 'rgba(240,240,240,0.85)';
const RIB2_PLAIN_LINE  = true;    // the plain view: a line through the closes in place of the cloud
const RIB2_LINE        = 'rgba(240,240,240,0.4)';
const RIB2_LINE_W      = 1.25;
const RIB_MONO_RGB = '225,228,235';   // Ribbon's lines and plain views: monochrome — one grey-white; the side shown by a filled dot (close above the cost basis) vs a ring (below)
const RIB2_CB_CIRCLES      = true;   // the plain view: a circle at each close, its radius the close's distance to the cost basis
const RIB2_CB_CIRCLE_ALPHA = 0.35;   // (white)
const RIB2_CB_CIRCLE_W     = 1;
const RIB2_DOT         = 0.08;
const RIB2_DOT_PX      = [1.5, 3];
// The ribbon's color view (a click: _ribbonView 'color'): the glow rings and dots in teal / red by close vs cost basis (the
// cloud's rule); each dot's radius RIB3_DOT_MIN … RIB3_DOT_MAX of the slot as
// the volume ratio r runs RIB3_VOL_LO … RIB3_VOL_HI (eased RIB3_VOL_EASE),
// held to RIB3_DOT_PX.
const RIB3_UP_RGB   = '38,166,154';
const RIB3_DN_RGB   = '239,83,80';
const RIB3_DOT_MIN  = 0.04;
const RIB3_DOT_MAX  = 0.24;
const RIB3_VOL_LO   = 0.5;
const RIB3_VOL_HI   = 2;
const RIB3_VOL_EASE = 1.6;   // > 1: average days held down, heavy days rise fast (monotonic, so the volume order is kept)
const RIB3_DOT_PX   = [1.2, 8];
// …and every color's strength by the same eased volume ratio g: opacity ×
// (RIB3_W_MIN + (1 − RIB3_W_MIN) · g). The glow and cloud are each one shape
// filled with a gradient along the run — a stop per bar — so a switch between
// teal and red blends across one bar gap instead of cutting.
const RIB3_W_MIN    = 0.4;
// The color view as a range-trading picture (RIB6_*): the glow's upper half
// (cost basis → high) a teal 'overbought' zone, its lower half (→ low) a red
// 'oversold' zone, each brightest at its edge; the inner close–cost-basis
// ribbon (and each close's dot) in the color of the zone the close leans
// into — grey at mid-range, full once the close is in the range's top /
// bottom fifth (|lean| ≥ 0.6, where (2c − h − l) / (h − l) is the lean).
const RIB6_HI_RGB      = RIB3_UP_RGB;     // the upper (overbought) zone: teal, as a close above the cost basis elsewhere
const RIB6_LO_RGB      = RIB3_DN_RGB;     // the lower (oversold) zone: red
const RIB6_ZONE_GAIN   = 1.25;            // the zones' strength × the plain glow's
const RIB6_CLOUD_ALPHA = 0.45;
const RIB6_LEAN_FULL   = 0.6;    // the glow / cloud strength's floor
const RIB3_W_EASE   = 0.9;    // …and its own gentler curve (the dots keep RIB3_VOL_EASE)
// The ribbon's lines view (the default click view): the range's edges (high
// and low curves) as thin grey lines, the cost-basis curve and a ring at
// each close — no cloud (the stems view fills it), teal / red by control
// and strength by volume as in the color view; each close a ring sized by
// volume (RIB3 sizing).
const RIB4_EDGE_ALPHA  = 0.45;   // the high / low curves, grey (RIB2_GLOW_RGB)
const RIB4_CLOUD_ALPHA = 0.4;    // the close–cost-basis cloud's fill
const RIB4_EDGE_W      = 1;
const RIB4_CB_ALPHA    = 0.85;   // the cost-basis line (lines view)
const RIB4_CB_W        = 1.5;
// The lines view's cost-basis line: volume orange at RIB4_VCB_ALPHA, its
// thickness along the curve by volume — RIB4_VCB_W[0] px on a quiet day up to
// RIB4_VCB_W[1] px from RIB3_VOL_HI× its 50-bar average (the dots' curve),
// blended between bars; filled as one band, so no overlaps darken it.
const RIB4_VCB_ALPHA   = 0.3;
const RIB4_VCB_W       = [0.6, 8];
const RIB4_RING_W      = 1.25;   // the close rings' outline (px)
const RIB4_STEM_ALPHA  = 0.75;   // the stems view: each bar's wick, teal / red like its ring (× its volume strength), from the ring to the high and the low
const RIB4_STEM_W      = 2.5;    // (was 1: thicker so the stems read clearly)
const RIB5_WICK_W      = 1;      // the pins view's wick (thin, so the thick stroke and the dot stand apart from it)
// The pins view: no ribbon; each bar a thin wick (RIB4_STEM_W) high → low, a
// thick stroke between its close and its cost basis (RIB5_BODY of the slot,
// held to RIB5_BODY_PX), and a filled dot at the close — one size for every
// bar, RIB5_DOT of the slot in radius (at most RIB5_DOT_MAX px), never less
// than RIB5_DOT_OVER px wider than the body on each side so it reads apart
// from it — all teal / red by close vs cost basis, strength by volume.
const RIB5_BODY        = 0.28;
const RIB5_BODY_PX     = [2.25, 5];   // (the body is the slot share less 1 px, then held here)
const RIB5_DOT         = 0.2;
const RIB5_DOT_MAX     = 6.5;
const RIB5_DOT_OVER    = 2;

/** Draws the candles in the current candle style (indicator menu) when it isn't
 * 'standard', from cm._styleCandles (each bar's resolved colors). */
class CandleStylePrimitive {
  constructor(cm) {
    this._cm = cm;
    const renderer = { draw: target => this._draw(target) };
    this._views = [{ renderer: () => renderer, zOrder: () => 'normal' }];
  }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._request = requestUpdate; }
  detached() { this._chart = this._series = this._request = null; }
  paneViews() { return this._views; }
  update() { this._request?.(); }

  _draw(target) {
    const cm = this._cm, bars = cm._styleCandles;
    if (!bars?.length || !this._chart || !this._series || !cm._bars?.length) return;   // (bars set only when this draws — see reveal)
    if (this._series.options().visible === false) return;   // candles toggled off (indicator menu) — every style hides
    const ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    const from = Math.max(0, Math.floor(range.from) - 1), to = Math.min(bars.length - 1, Math.ceil(range.to) + 1);
    const vol = k => +(cm._bars[k]?.Volume ?? cm._bars[k]?.volume ?? 0) || 0;
    const series = this._series, spacing = ts.options().barSpacing;
    // Trailing average over the bars before i (the first bars: those there are).
    const avgBefore = i => {
      let s = 0, n = 0;
      for (let k = Math.max(0, i - EQV_AVG_N); k < i; k++) { s += vol(k); n++; }
      return n ? s / n : vol(i);
    };
    if (cm._candleStyle === 'cbox') {   // plain candles (normal width) + the cost-basis box, its height by volume as on New territory
      target.useMediaCoordinateSpace(({ context: ctx }) => {
        const w = _candleBodyWidth(spacing, window.devicePixelRatio || 1);
        for (let i = from; i <= to; i++) {
          const b = bars[i];
          if (b?.open == null) continue;
          const x = ts.logicalToCoordinate(i);
          const yH = series.priceToCoordinate(b.high), yL = series.priceToCoordinate(b.low);
          const yO = series.priceToCoordinate(b.open), yC = series.priceToCoordinate(b.close);
          if (x == null || yH == null || yL == null || yO == null || yC == null) continue;
          _plainCandle(ctx, b, x, yH, yL, yO, yC, w);
          const a = avgBefore(i);
          _costBox(ctx, series, b, x, w, a > 0 ? vol(i) / a : 1, cm._faint);
        }
      });
      return;
    }
    if (cm._candleStyle === 'standard') {   // only while candles are faded (click): plain, wick split around the body
      target.useMediaCoordinateSpace(({ context: ctx }) => {
        const w = _candleBodyWidth(spacing, window.devicePixelRatio || 1);
        for (let i = from; i <= to; i++) {
          const b = bars[i];
          if (b?.open == null) continue;
          const x = ts.logicalToCoordinate(i);
          const yH = series.priceToCoordinate(b.high), yL = series.priceToCoordinate(b.low);
          const yO = series.priceToCoordinate(b.open), yC = series.priceToCoordinate(b.close);
          if (x == null || yH == null || yL == null || yO == null || yC == null) continue;
          _plainCandle(ctx, b, x, yH, yL, yO, yC, w);
        }
      });
      return;
    }
    if (cm._candleStyle === 'mono') {
      const mv = MONO_SET[cm._monoView ?? 0].view;
      if (mv === 'pins') {   // Cost basis's pins view, in the one grey
        const volR = i => { const a = avgBefore(i); return a > 0 ? vol(i) / a : 1; };
        this._drawRibbon2(target, bars, from, to, ts, series, { color: true, lines: true, pins: true, mono: isDark() ? MONO_DARK : MONO_LIGHT, volR });
        return;
      }
      if (mv === 'stream' || mv === 'path') {   // Wave's modelled tape / its tape (the OHLC path), in the one even grey
        const g = `rgb(${isDark() ? MONO_DARK : MONO_LIGHT})`;   // opaque: a faded view fades the finished layer, so the spine can't show through the fill
        const grey = bars.map(b => (b?.open == null ? b : { ...b, color: g, borderColor: g, wickColor: g }));
        const vr = i => { const a = avgBefore(i); return a > 0 ? vol(i) / a : 1; };
        if (mv === 'stream') this._drawModelTape(target, grey, from, to, ts, series, spacing, vr, MONO_SET[cm._monoView ?? 0].faint ? MONO_STREAM_FAINT : 1);
        else if (!MONO_SET[cm._monoView ?? 0].faint) this._drawWaveLines(target, grey, from, to, ts, series, spacing, vr);
        else {   // faded: drawn opaque on a layer, then the layer faded as a whole, so the pause over the legs can't double up brighter
          const solid = `rgb(${isDark() ? MONO_DARK : MONO_LIGHT})`;
          const opaque = bars.map(b => (b?.open == null ? b : { ...b, color: solid, borderColor: solid, wickColor: solid }));
          target.useBitmapCoordinateSpace(({ context, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr2 }) => {
            const cv = this._monoLayer && this._monoLayer.width === bitmapSize.width && this._monoLayer.height === bitmapSize.height
              ? this._monoLayer : (this._monoLayer = Object.assign(document.createElement('canvas'), { width: bitmapSize.width, height: bitmapSize.height }));
            const c2 = cv.getContext('2d');
            c2.setTransform(1, 0, 0, 1, 0, 0); c2.clearRect(0, 0, cv.width, cv.height); c2.scale(hr, vr2);
            const layer = { useMediaCoordinateSpace: fn => fn({ context: c2, mediaSize: { width: bitmapSize.width / hr, height: bitmapSize.height / vr2 } }) };
            this._drawWaveLines(layer, opaque, from, to, ts, series, spacing, vr);
            context.save(); context.globalAlpha = MONO_STREAM_FAINT; context.drawImage(cv, 0, 0); context.restore();
          });
        }
        return;
      }
      if (mv === 'wave' || mv === 'diamond') {   // the color styles' shapes, in the one grey: up days a see-through fill, down days an outline
        const rgb = isDark() ? MONO_DARK : MONO_LIGHT;
        // The diamonds: drawn opaque on their own layer, then the layer faded as
        // a whole (MONO_DIAMOND_EDGE) — so the wick and the outline meeting at
        // the tips can't double up into a brighter seam.
        const solid = `rgba(${rgb},${mv === 'diamond' ? 1 : MONO_ALPHA})`;
        const see = `rgba(${rgb},${(mv === 'diamond' ? MONO_DIAMOND_FILL / MONO_DIAMOND_EDGE : MONO_ALPHA * MONO_FILL_ALPHA).toFixed(3)})`;
        const grey = bars.map(b => (b?.open == null ? b : { ...b, color: b.close >= b.open ? see : C_CLEAR, borderColor: solid, wickColor: solid }));
        if (mv === 'diamond') {
          target.useBitmapCoordinateSpace(({ context, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
            const cv = this._monoLayer && this._monoLayer.width === bitmapSize.width && this._monoLayer.height === bitmapSize.height
              ? this._monoLayer : (this._monoLayer = Object.assign(document.createElement('canvas'), { width: bitmapSize.width, height: bitmapSize.height }));
            const c2 = cv.getContext('2d');
            c2.setTransform(1, 0, 0, 1, 0, 0); c2.clearRect(0, 0, cv.width, cv.height); c2.scale(hr, vr);
            const layer = { useMediaCoordinateSpace: fn => fn({ context: c2, mediaSize: { width: bitmapSize.width / hr, height: bitmapSize.height / vr } }) };
            this._drawPlainPlus(layer, grey, from, to, ts, series, spacing, 'ctri', null, MONO_LINE_THIN);
            context.save(); context.globalAlpha = MONO_DIAMOND_EDGE; context.drawImage(cv, 0, 0); context.restore();
          });
        }
        else {
          this._drawWave(target, grey, from, to, ts, series, spacing);
          this._drawWaveDots(target, grey, from, to, ts, series, spacing, avgBefore, vol, true);
        }
        return;
      }
      this._drawMono(target, bars, from, to, ts, series, spacing, MONO_SET[cm._monoView ?? 0].view, i => { const a = avgBefore(i); return a > 0 ? vol(i) / a : 1; });
      return;
    }
    if (cm._candleStyle === 'ribbon2') {
      const view = cm._ribbonView ?? 'stems';   // its click view
      const volR = i => { const a = avgBefore(i); return a > 0 ? vol(i) / a : 1; };
      this._drawRibbon2(target, bars, from, to, ts, series, view === 'plain' ? { volR } : { color: true, lines: view === 'lines' || view === 'stems' || view === 'pins', stems: view === 'stems', pins: view === 'pins', volR });
      return;
    }
    if (cm._candleStyle === 'cpins') {   // Cost basis's pins (moved from Ribbon): teal / red
      const volR = i => { const a = avgBefore(i); return a > 0 ? vol(i) / a : 1; };
      this._drawRibbon2(target, bars, from, to, ts, series, { color: true, lines: true, pins: true, volR });
      return;
    }
    if (cm._candleStyle === 'tri') {
      if (cm._triView) this._drawTriViews(target, bars, from, to, ts, series, spacing, cm._triView, i => { const a = avgBefore(i); return a > 0 ? vol(i) / a : 1; });
      else this._drawTriangles(target, bars, from, to, ts, series, spacing);
      return;
    }
    if (cm._candleStyle === 'vpt') {
      this._drawProfilesOverTime(target, bars, from, to, ts, series, spacing, i => { const a = avgBefore(i); return a > 0 ? vol(i) / a : 1; });
      return;
    }
    if (cm._candleStyle === 'vpc') {
      this._drawCandleProfiles(target, bars, from, to, ts, series, spacing, i => { const a = avgBefore(i); return a > 0 ? vol(i) / a : 1; });
      return;
    }
    if (cm._candleStyle === 'terr' || cm._candleStyle === 'ctri') {
      this._drawPlainPlus(target, bars, from, to, ts, series, spacing, cm._candleStyle, i => { const a = avgBefore(i); return a > 0 ? vol(i) / a : 1; });
      return;
    }
    if (cm._candleStyle === 'wavecb' && WAVE_SET[cm._waveView ?? 0].lines) {   // its tape views: the simulated lower-timeframe path
      const volR = i => { const a = avgBefore(i); return a > 0 ? vol(i) / a : 1; };
      if (WAVE_SET[cm._waveView ?? 0].model) this._drawModelTape(target, bars, from, to, ts, series, spacing, volR);
      else this._drawWaveLines(target, bars, from, to, ts, series, spacing, volR);
      return;
    }
    if (cm._candleStyle === 'wave' || cm._candleStyle === 'wavecb') {
      this._drawWave(target, bars, from, to, ts, series, spacing);
      if (cm._candleStyle === 'wavecb') this._drawWaveDots(target, bars, from, to, ts, series, spacing, avgBefore, vol);
      return;
    }
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      for (let i = from; i <= to; i++) {
        const b = bars[i];
        if (b?.open == null) continue;
        const x = ts.logicalToCoordinate(i);
        const yH = series.priceToCoordinate(b.high), yL = series.priceToCoordinate(b.low);
        const yO = series.priceToCoordinate(b.open), yC = series.priceToCoordinate(b.close);
        if (x == null || yH == null || yL == null || yO == null || yC == null) continue;
        const avg = avgBefore(i), r = avg > 0 ? vol(i) / avg : 1;
        const f = r <= 1 ? EQV_W_MIN + (EQV_W_AVG - EQV_W_MIN) * r
          : Math.min(EQV_W_MAX, EQV_W_AVG + (EQV_W_MAX - EQV_W_AVG) * (r - 1) / (EQV_W_FULL - 1));
        const w = Math.max(1, spacing * f);
        const up = b.close >= b.open;
        const fill = b.color ?? (up ? C_UP : C_DOWN), edge = b.borderColor ?? (up ? C_UP : C_DOWN), wick = b.wickColor ?? (up ? C_UP : C_DOWN);
        const top = Math.min(yO, yC), h = Math.max(1, Math.abs(yC - yO));
        if (wick !== C_CLEAR) { ctx.fillStyle = wick; _splitWick(ctx, x, yH, yL, top, top + h, w >= 4 ? 1 : 0.75); }
        if (fill !== C_CLEAR) { ctx.fillStyle = fill; ctx.fillRect(x - w / 2, top, w, h); }
        if (edge !== C_CLEAR && edge !== fill && w >= 3) {
          ctx.strokeStyle = edge; ctx.lineWidth = 1;
          ctx.strokeRect(x - w / 2 + 0.5, top + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
        }
        _costBox(ctx, series, b, x, w, r, cm._faint);   // the cost-basis level, as on New territory
      }
    });
  }
}

/** Wave + cost basis's dots: where each bar's wave crosses its cost-basis
 * level, sized by the day's volume (hollowDown: down days as rings — the
 * Monochrome style's look). */
CandleStylePrimitive.prototype._drawWaveDots = function (target, bars, from, to, ts, series, spacing, avgBefore, vol, hollowDown = false) {
  target.useMediaCoordinateSpace(({ context: ctx }) => {   // the cost-basis dots, on the curves
    const rOf = i => {   // the dot's radius by the day's volume
      const a = avgBefore(i), g = Math.pow(Math.max(0, Math.min(1, ((a > 0 ? vol(i) / a : 1) - RIB3_VOL_LO) / (RIB3_VOL_HI - RIB3_VOL_LO))), RIB3_VOL_EASE);
      return Math.max(WAVECB_R_PX[0], Math.min(WAVECB_R_PX[1], spacing * (WAVECB_R[0] + (WAVECB_R[1] - WAVECB_R[0]) * g)));
    };
    for (let i = from; i <= to; i++) {
      const b = bars[i];
      if (b?.open == null) continue;
      const x = ts.logicalToCoordinate(i);
      const up = b.close >= b.open;
      const [p1, p2] = up ? [b.low, b.high] : [b.high, b.low];
      const y1 = series.priceToCoordinate(p1), y2 = series.priceToCoordinate(p2);
      const yO = series.priceToCoordinate(b.open), yC = series.priceToCoordinate(b.close);
      const yT = series.priceToCoordinate((b.high + b.low + b.close) / 3);
      if (x == null || y1 == null || y2 == null || yO == null || yC == null || yT == null) continue;
      const { fill, edge } = _shapeColors(b);
      const color = edge ?? fill;
      if (!color) continue;
      // Where the wave crosses the level on its middle run (low ↔ high —
      // it always does, once): S(u) = f there, u ∈ [0, 1].
      let t = 0.5;
      if (Math.abs(y2 - y1) >= 0.5) {
        const { t1, D } = _waveTurns((yO - y1) / (y2 - y1), (yC - y1) / (y2 - y1));
        const f = Math.max(0, Math.min(1, (yT - y1) / (y2 - y1)));
        let lo = 0, hi = 1;
        for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (m * m * (3 - 2 * m) < f) lo = m; else hi = m; }
        t = t1 + ((lo + hi) / 2) * D;
      }
      ctx.beginPath(); ctx.arc(x - spacing / 2 + t * spacing, yT, rOf(i), 0, Math.PI * 2);
      if (hollowDown && !up) { ctx.strokeStyle = color; ctx.lineWidth = 1.25; ctx.stroke(); } else { ctx.fillStyle = color; ctx.fill(); }
    }
  });
};

/** The candle-profile model (see VPC_*): bar b's estimated volume over nb
 *  price bins — d (sums to 1), its peak kPoc — and, for the time view, the
 *  path's legs and its per-price weight (tilt lam over normaliser Z). */
function _vpcModel(b, nb) {
  const R = b.high - b.low;
  // The path's legs (open → nearer extreme → other → close), as prices.
  const hiFirst = b.high - b.open < b.open - b.low || (b.high - b.open === b.open - b.low && b.close < b.open);
  const legs = hiFirst ? [[b.open, b.high], [b.high, b.low], [b.low, b.close]] : [[b.open, b.low], [b.low, b.high], [b.high, b.close]];
  const cb = (b.high + b.low + b.close) / 3;
  // 1. The path: how much of the day's trading passed each price — the
  //    share of each bin every leg covers (a wick a round trip, two
  //    passes), thinning to nothing toward each extreme (VPC_TIP), where
  //    price only touched and turned.
  const path = new Array(nb).fill(0), mids = new Array(nb);
  for (let k = 0; k < nb; k++) {
    const lo = b.low + R * k / nb, hi = b.low + R * (k + 1) / nb, mid = (lo + hi) / 2;
    mids[k] = mid;
    for (const [p, q] of legs) {
      const a = Math.min(p, q), c = Math.max(p, q);
      path[k] += Math.max(0, Math.min(hi, c) - Math.max(lo, a)) / (hi - lo);
    }
    const tip = Math.min(mid - b.low, b.high - mid) / (R * VPC_TIP);
    path[k] *= Math.min(1, Math.max(0, tip)) ** 0.75;
  }
  // 2. The auctions: a fixed share of the day's volume trades at the open
  //    and, the most of any single price, at the close (VPC_AUCT_*) —
  //    placed at those prices, split between the two nearest bins.
  const auct = new Array(nb).fill(0);
  // (each over a narrow band, VPC_AUCT_SD of the range: the last and
  // first minutes trade near those prices, not at one exact tick)
  const asd = Math.max(R / nb, R * VPC_AUCT_SD);
  const put = (p, w) => {
    let t = 0; const g = mids.map(mid => { const v = Math.exp(-0.5 * ((mid - p) / asd) ** 2); t += v; return v; });
    for (let k = 0; k < nb; k++) auct[k] += w * g[k] / (t || 1);
  };
  put(b.open, VPC_AUCT_OPEN); put(b.close, VPC_AUCT_CLOSE);
  // 3. The cost basis: the whole distribution's volume-weighted average
  //    must equal (H + L + C) / 3 — the price this bar feeds every aVWAP.
  //    The path's share is tilted (the least change that does it: an
  //    exponential reweighting) until it does; no shape is chosen.
  const aw = VPC_AUCT_OPEN + VPC_AUCT_CLOSE, pw = 1 - aw;
  const lim = (mids[1] ?? mids[0]), limHi = (mids[nb - 2] ?? mids[nb - 1]);
  const target = Math.max(lim, Math.min(limHi, (cb - VPC_AUCT_OPEN * b.open - VPC_AUCT_CLOSE * b.close) / pw));
  const tilted = lam => {
    let sw = 0, sm = 0;
    const w = path.map((v, k) => { const x = v * Math.exp(lam * (mids[k] - cb) / R); sw += x; sm += x * mids[k]; return x; });
    return { w, sw, lam, mean: sw > 0 ? sm / sw : cb };
  };
  let lo = -60, hi = 60, T = tilted(0);
  for (let it = 0; it < 40 && Math.abs(T.mean - target) > R * 1e-4; it++) {
    const lam = (lo + hi) / 2; T = tilted(lam);
    if (T.mean < target) lo = lam; else hi = lam;
  }
  const d = new Array(nb);
  let m = 0, kPoc = 0;
  for (let k = 0; k < nb; k++) {
    d[k] = pw * T.w[k] / (T.sw || 1) + auct[k];
    if (d[k] > m) { m = d[k]; kPoc = k; }
  }
  return { R, cb, legs, mids, d, m, kPoc, lam: T.lam, Z: T.sw || 1, pw };
}

/** Profiles over time (COST_SET 'vpt'): the candle-profile model unfolded in time — see VPT_*. */
CandleStylePrimitive.prototype._drawProfilesOverTime = function (target, bars, from, to, ts, series, spacing, volR) {
  // Left to right is a volume clock: equal distance, equal volume traded —
  // so the day's cost basis is exactly the line's average height across the
  // slot, and the shading above and below it balances.
  const tOf = c => Math.max(0, Math.min(1, c));
  // The shape drawn opaque on one layer and faded whole (no beading where
  // strokes overlap); under it, each day's balance fill — the space between
  // the path and its cost basis — whose straight edge is the cost basis.
  const fills = [];
  target.useBitmapCoordinateSpace(({ context, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
    const layer = key => {
      const c = this[key] && this[key].width === bitmapSize.width && this[key].height === bitmapSize.height
        ? this[key] : (this[key] = Object.assign(document.createElement('canvas'), { width: bitmapSize.width, height: bitmapSize.height }));
      const x = c.getContext('2d');
      x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height); x.scale(hr, vr);
      x.lineCap = 'round'; x.lineJoin = 'round';
      return [c, x];
    };
    const [cvS, S] = layer('_vptLayer');
    for (let i = from; i <= to; i++) {
      const b = bars[i];
      if (b?.open == null) continue;
      const x = ts.logicalToCoordinate(i);
      const yH = series.priceToCoordinate(b.high), yL = series.priceToCoordinate(b.low);
      if (x == null || yH == null || yL == null) continue;
      const { fill, edge } = _shapeColors(b);
      const color = fill ?? edge;
      if (!color) continue;
      const W = spacing * VPC_W, x0 = x - W / 2, R = b.high - b.low;
      const g = Math.max(0, Math.min(1, (volR(i) - VPC_VOL_LO) / (VPC_VOL_HI - VPC_VOL_LO)));
      const thick = Math.min(VPT_THICK[1], Math.max(VPT_THICK[0], spacing * VPT_THICK[2])) * (VPC_VOL[0] + (VPC_VOL[1] - VPC_VOL[0]) * g);
      S.strokeStyle = color;
      const Y = p => series.priceToCoordinate(p);
      if (!(R > 0) || yL - yH < 2) {   // no range: a flat bar through the day
        S.lineWidth = thick; S.beginPath(); S.moveTo(x0, Y(b.close)); S.lineTo(x0 + W, Y(b.close)); S.stroke();
        continue;
      }
      const nb = Math.max(3, Math.min(VPC_BINS, Math.round((yL - yH) / VPC_BINS_PX)));
      const M = _vpcModel(b, nb);
      // The profile's weight per unit of price, per pass: the shape's
      // thickness — swelling where the day's volume sat, thin at wick tips.
      const f = p => Math.min(1, Math.max(0, Math.min(p - b.low, b.high - p) / (R * VPC_TIP))) ** 0.75
        * Math.exp(M.lam * (p - M.cb) / R) * M.pw / (M.Z * (R / nb));
      let fMax = 0;
      for (let k = 0; k <= 64; k++) fMax = Math.max(fMax, f(b.low + R * k / 64));
      // Walk the legs in small price steps, adding up the volume traded.
      const pts = [[b.open, 0, 1]];   // [price, volume so far, thickness 0–1]
      let c = VPC_AUCT_OPEN;
      pts.push([b.open, c, 1]);   // the opening auction: time passes, price holds, heavy
      const total = M.legs.reduce((a, [p, q]) => a + Math.abs(q - p), 0);
      const steps = Math.max(12, Math.min(160, Math.round(total / R * (yL - yH) / 1.5)));
      for (const [p, q] of M.legs) {
        const n = Math.max(2, Math.round(steps * Math.abs(q - p) / total));
        for (let j = 1; j <= n; j++) {
          const a = p + (q - p) * (j - 1) / n, z = p + (q - p) * j / n, fm = f((a + z) / 2);
          c += fm * Math.abs(z - a);
          pts.push([z, c, fm / (fMax || 1)]);
        }
      }
      const cEnd = c + VPC_AUCT_CLOSE;
      pts.push([b.close, cEnd, 1]);   // the closing auction, the heaviest print
      let poly = [];
      for (let j = 1; j < pts.length; j++) {
        const [p0, c0] = pts[j - 1], [p1, c1, w] = pts[j];
        const t0 = tOf(c0 / cEnd), t1 = tOf(c1 / cEnd);
        const y0 = Y(p0), y1 = Y(p1);
        if (y0 != null && y1 != null) { if (!poly.length) poly.push([x0 + W * t0, y0]); poly.push([x0 + W * t1, y1]); }
        if (y0 == null || y1 == null) continue;
        S.lineWidth = VPT_THICK[0] * 0.5 + thick * w;
        S.beginPath(); S.moveTo(x0 + W * t0, y0); S.lineTo(x0 + W * t1, y1); S.stroke();
      }
      const yc = Y(M.cb);
      if (yc != null && poly.length > 1) {
        fills.push([poly, yc, color, M.d, yL, yH, nb]);
      }
    }
    context.save();
    // The balance fills: the space between the path and the cost basis —
    // clipped exactly to the path, so it meets the line with no gap — shaded
    // by the day's own volume profile: brightest at the prices the profile
    // says were traded most (usually around the cost basis), fading where
    // trading was thin. A volume profile, played out over the day.
    for (const [poly, yc, col, d, yL, yH, nb] of fills) {
      const m = col.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (!m) continue;
      const rgb = `${m[1]},${m[2]},${m[3]}`, a0 = m[4] != null ? +m[4] : 1;
      const sm = d.map((v, k) => (d[Math.max(0, k - 1)] + 2 * v + d[Math.min(nb - 1, k + 1)]) / 4);
      const dMax = Math.max(...sm) || 1, bh = (yL - yH) / nb;
      const gr = context.createLinearGradient(0, yL * vr, 0, yH * vr);
      for (let k = 0; k < nb; k++) {
        const a = VPT_FILL_ALPHA * a0 * (VPT_FILL_FLOOR + (1 - VPT_FILL_FLOOR) * (sm[k] / dMax) ** VPT_FILL_GAMMA);
        gr.addColorStop((k + 0.5) / nb, `rgba(${rgb},${a.toFixed(3)})`);
      }
      context.fillStyle = gr;
      // The four corners at the open and close ends rounded (VPT_CORNER px,
      // less on a short side): the walls bend into the path and the edge.
      const n = poly.length, xa = poly[0][0], xb = poly[n - 1][0], ya = poly[0][1], yb = poly[n - 1][1];
      const ra = Math.min(VPT_CORNER, Math.abs(ya - yc) / 2, (xb - xa) / 3), rb = Math.min(VPT_CORNER, Math.abs(yb - yc) / 2, (xb - xa) / 3);
      const sa = Math.sign(ya - yc) || 1, sb = Math.sign(yb - yc) || 1;
      let i0 = 1; while (i0 < n - 1 && poly[i0][0] < xa + ra) i0++;
      let i1 = n - 2; while (i1 > i0 && poly[i1][0] > xb - rb) i1--;
      const X = v => v * hr, Yv = v => v * vr;
      context.beginPath();
      context.moveTo(X(xa + ra), Yv(yc));
      context.quadraticCurveTo(X(xa), Yv(yc), X(xa), Yv(yc + sa * ra));      // edge → wall
      context.lineTo(X(xa), Yv(ya - sa * ra));
      context.quadraticCurveTo(X(xa), Yv(ya), X(poly[i0][0]), Yv(poly[i0][1]));   // wall → path
      for (let k = i0 + 1; k <= i1; k++) context.lineTo(X(poly[k][0]), Yv(poly[k][1]));
      context.quadraticCurveTo(X(xb), Yv(yb), X(xb), Yv(yb - sb * rb));      // path → wall
      context.lineTo(X(xb), Yv(yc + sb * rb));
      context.quadraticCurveTo(X(xb), Yv(yc), X(xb - rb), Yv(yc));          // wall → edge
      context.closePath(); context.fill();
    }
    context.globalAlpha = VPT_ALPHA; context.drawImage(cvS, 0, 0);
    context.restore();
  });
};

/** Candle profiles (COST_SET 'vpc'): each candle its own estimated volume profile — see VPC_*. */
CandleStylePrimitive.prototype._drawCandleProfiles = function (target, bars, from, to, ts, series, spacing, volR) {
  target.useMediaCoordinateSpace(({ context: ctx }) => {
    for (let i = from; i <= to; i++) {
      const b = bars[i];
      if (b?.open == null) continue;
      const x = ts.logicalToCoordinate(i);
      const yH = series.priceToCoordinate(b.high), yL = series.priceToCoordinate(b.low);
      if (x == null || yH == null || yL == null) continue;
      const { fill, edge } = _shapeColors(b);
      const color = fill ?? edge;
      if (!color) continue;
      const R = b.high - b.low;
      const g = Math.max(0, Math.min(1, (volR(i) - VPC_VOL_LO) / (VPC_VOL_HI - VPC_VOL_LO)));
      const wMax = Math.max(1, spacing * VPC_W * (VPC_VOL[0] + (VPC_VOL[1] - VPC_VOL[0]) * g));
      ctx.fillStyle = color;
      if (!(R > 0) || yL - yH < 2) {   // no range: one bin
        ctx.globalAlpha = VPC_POC_ALPHA; ctx.fillRect(x - wMax / 2, Math.min(yH, yL) - 0.5, wMax, 1);
        continue;
      }
      const nb = Math.max(3, Math.min(VPC_BINS, Math.round((yL - yH) / VPC_BINS_PX)));
      const { d } = _vpcModel(b, nb);
      let m = 0, kPoc = 0;
      // A distribution, mirrored about the candle's centre: one smooth outline
      // through the bins' half-widths (a violin), filled soft, its widest
      // point — the point of control — a solid line across it.
      // For the eye only: the widths eased with their neighbours (1-2-1) and
      // traced as one curve through the bins' midpoints — no corners.
      const sm = d.map((v, k) => (d[Math.max(0, k - 1)] + 2 * v + d[Math.min(nb - 1, k + 1)]) / 4);
      const sMax = Math.max(...sm) || 1;
      const bh = (yL - yH) / nb, half = k => Math.max(0.35, wMax * sm[k] / sMax / 2);
      const side = dir => {   // a smooth run from the low end to the high end, on one side
        const P = [[x, yL]];
        for (let k = 0; k < nb; k++) P.push([x + dir * half(k), yL - (k + 0.5) * bh]);
        P.push([x, yH]);
        return P;
      };
      const R1 = side(1), L1 = side(-1).reverse();
      const trace = (P, first) => {
        if (first) ctx.moveTo(P[0][0], P[0][1]); else ctx.lineTo(P[0][0], P[0][1]);
        for (let k = 1; k < P.length - 1; k++) {
          const mx = (P[k][0] + P[k + 1][0]) / 2, my = (P[k][1] + P[k + 1][1]) / 2;
          ctx.quadraticCurveTo(P[k][0], P[k][1], mx, my);
        }
        ctx.lineTo(P[P.length - 1][0], P[P.length - 1][1]);
      };
      ctx.beginPath();
      trace(R1, true);
      trace(L1, false);
      ctx.closePath();
      // No outline: an open, floating estimate, one even strength — only its
      // width means volume. The body (open to close) is a lighter tone of the
      // same fill, not a denser one, so it marks the open and close without
      // claiming more trading there.
      const yO = series.priceToCoordinate(b.open), yC = series.priceToCoordinate(b.close);
      ctx.save();
      ctx.clip();
      ctx.globalAlpha = VPC_ALPHA;
      ctx.fillRect(x - wMax, yH - 1, wMax * 2, yL - yH + 2);
      if (yO != null && yC != null) {
        ctx.globalAlpha = VPC_BODY_TONE;
        ctx.fillStyle = isDark() ? '#fff' : '#000';
        ctx.fillRect(x - wMax, Math.min(yO, yC), wMax * 2, Math.max(1, Math.abs(yC - yO)));
        ctx.fillStyle = color;
      }
      ctx.restore();
      kPoc = sm.indexOf(sMax);
      const yP = yL - (kPoc + 0.5) * bh, hp = half(kPoc);
      ctx.globalAlpha = VPC_POC_ALPHA; ctx.fillRect(x - hp, yP - 0.5, hp * 2, 1);
    }
    ctx.globalAlpha = 1;
  });
};

/** The Monochrome style (MONO_SET): classic price bars in one grey. */
CandleStylePrimitive.prototype._drawMono = function (target, bars, from, to, ts, series, spacing, view, volR) {
  const rgb = isDark() ? MONO_DARK : MONO_LIGHT;
  const col = a => `rgba(${rgb},${a.toFixed(3)})`;
  target.useMediaCoordinateSpace(({ context: ctx }) => {
    const tick = Math.max(MONO_TICK_PX[0], Math.min(MONO_TICK_PX[1], spacing * MONO_TICK));
    const crisp = (x, w) => (Math.round(w) % 2 ? Math.round(x) + 0.5 : Math.round(x));   // sharp 1 px / 3 px lines
    if (view === 'line') {   // faint high–low sticks, then one line through the closes
      ctx.strokeStyle = col(MONO_ALPHA * MONO_RANGE_ALPHA); ctx.lineWidth = 1;
      ctx.beginPath();
      const pts = [];
      for (let i = from; i <= to; i++) {
        const b = bars[i];
        if (b?.open == null) continue;
        const x = ts.logicalToCoordinate(i), yH = series.priceToCoordinate(b.high), yL = series.priceToCoordinate(b.low), yC = series.priceToCoordinate(b.close);
        if (x == null || yH == null || yL == null || yC == null) continue;
        const xc = crisp(x, 1);
        ctx.moveTo(xc, yH); ctx.lineTo(xc, yL);
        pts.push(x, yC);
      }
      ctx.stroke();
      if (pts.length >= 4) {
        ctx.strokeStyle = col(MONO_ALPHA); ctx.lineWidth = MONO_LINE_W; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(pts[0], pts[1]);
        for (let k = 2; k < pts.length; k += 2) ctx.lineTo(pts[k], pts[k + 1]);
        ctx.stroke();
      }
      return;
    }
    const bw = _candleBodyWidth(spacing, window.devicePixelRatio || 1);
    for (let i = from; i <= to; i++) {
      const b = bars[i];
      if (b?.open == null) continue;
      const x = ts.logicalToCoordinate(i);
      const yH = series.priceToCoordinate(b.high), yL = series.priceToCoordinate(b.low);
      const yO = series.priceToCoordinate(b.open), yC = series.priceToCoordinate(b.close);
      if (x == null || yH == null || yL == null || yO == null || yC == null) continue;
      if (view === 'hollow') {   // up days a see-through fill, down days an outline; the wick stops at the body
        const top = Math.min(yO, yC), bot = Math.max(yO, yC, top + 1), up = b.close >= b.open;
        ctx.fillStyle = col(MONO_HOLLOW_EDGE);
        _splitWick(ctx, x, yH, yL, top, bot, 1);
        if (!up && bw >= 3) {   // down day: an outline
          ctx.strokeStyle = col(MONO_HOLLOW_EDGE); ctx.lineWidth = 1;
          ctx.strokeRect(Math.round(x - bw / 2) + 0.5, Math.round(top) + 0.5, Math.max(1, Math.round(bw) - 1), Math.max(0, Math.round(bot - top) - 1));
        } else {   // up day (or too thin to outline): a see-through fill with a solid edge
          ctx.fillStyle = col(MONO_ALPHA * MONO_FILL_ALPHA);
          ctx.fillRect(x - bw / 2, top, bw, bot - top);
          if (bw >= 3) {
            ctx.strokeStyle = col(MONO_HOLLOW_EDGE); ctx.lineWidth = 1;
            ctx.strokeRect(Math.round(x - bw / 2) + 0.5, Math.round(top) + 0.5, Math.max(1, Math.round(bw) - 1), Math.max(0, Math.round(bot - top) - 1));
          }
        }
        continue;
      }
      let w = 1, a = MONO_ALPHA;
      if (view === 'vol') {   // OHLCV: thicker, brighter on heavy volume
        const g = Math.max(0, Math.min(1, (volR(i) - MONO_VOL_LO) / (MONO_VOL_HI - MONO_VOL_LO)));
        w = MONO_VOL_W[0] + (MONO_VOL_W[1] - MONO_VOL_W[0]) * g;
        a = MONO_VOL_ALPHA[0] + (MONO_VOL_ALPHA[1] - MONO_VOL_ALPHA[0]) * g;
      }
      ctx.strokeStyle = col(a); ctx.lineWidth = w; ctx.lineCap = 'butt';
      const xc = view === 'vol' ? x : crisp(x, 1);
      ctx.beginPath();
      ctx.moveTo(xc, yH - (w > 1 ? 0 : 0)); ctx.lineTo(xc, yL);   // the stick
      const yc = view === 'vol' ? yC : Math.round(yC) + 0.5, yo = view === 'vol' ? yO : Math.round(yO) + 0.5;
      { ctx.moveTo(xc - w / 2, yo); ctx.lineTo(xc - w / 2 - tick, yo); }   // open, left
      ctx.moveTo(xc + w / 2, yc); ctx.lineTo(xc + w / 2 + tick, yc);                           // close, right
      ctx.stroke();
    }
  });
};

/** A candle's wick as two pieces — high to the body's top, the body's bottom
 * to low — never through the body, so a see-through body stays clean. */
function _splitWick(ctx, x, yH, yL, top, bottom, ww) {
  const hi = Math.min(yH, yL), lo = Math.max(yH, yL), x0 = Math.round(x) - ww / 2;
  if (top > hi) ctx.fillRect(x0, hi, ww, top - hi);
  if (lo > bottom) ctx.fillRect(x0, bottom, ww, lo - bottom);
}

/** A bar's drawing colors as { fill, edge, wick } (null where clear): its own
 * (a coloring's or the faded tint), else plain teal / red. */
function _shapeColors(b) {
  const up = b.close >= b.open, dflt = up ? C_UP : C_DOWN;
  const plain = b.color == null && b.borderColor == null && b.wickColor == null;
  const c = v => (v == null ? (plain ? dflt : null) : v === C_CLEAR ? null : v);
  return { fill: c(b.color), edge: c(b.borderColor), wick: c(b.wickColor) ?? c(b.borderColor) };
}

/** Fill the current path in fill, then outline it in edge (1 px) if it differs. */
function _fillStroke(ctx, fill, edge) {
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (edge && edge !== fill) { ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.lineJoin = 'miter'; ctx.stroke(); }
}

/** One plain candle (wick, body, border) at x in the bar's colors — the
 * series' own look, for the styles that build on it. */
function _plainCandle(ctx, b, x, yH, yL, yO, yC, w, wickW = 1) {
  const up = b.close >= b.open;
  const fill = b.color ?? (up ? C_UP : C_DOWN), edge = b.borderColor ?? (up ? C_UP : C_DOWN), wick = b.wickColor ?? (up ? C_UP : C_DOWN);
  const top = Math.min(yO, yC), h = Math.max(1, Math.abs(yC - yO));
  if (wick !== C_CLEAR) { ctx.fillStyle = wick; _splitWick(ctx, x, yH, yL, top, top + h, wickW); }
  if (fill !== C_CLEAR) { ctx.fillStyle = fill; ctx.fillRect(x - w / 2, top, w, h); }
  if (edge !== C_CLEAR && edge !== fill && w >= 3) {
    ctx.strokeStyle = edge; ctx.lineWidth = 1;
    ctx.strokeRect(x - w / 2 + 0.5, top + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
  }
}

/** 'ctri' (see its branch) and 'terr' — plain candles plus:
 *   terr  the part within the previous bar's high–low dimmed (TERR_DIM),
 *         what lies beyond it — new prices — solid. */
/** The faint volume-orange cost-basis line (RIB4_VCB_*): a monotone curve
 * through each point's t (the bar's (H + L + C) / 3, in pixels), its
 * thickness by volume (volLin(p) ∈ [0, 1], eased RIB3_VOL_EASE) blended
 * between bars, filled as one band along the normals so nothing darkens.
 * pts: [{ x, t, i }] at least two. Used by the ribbon's lines view and the
 * new-territory style. */
function _volCostLine(ctx, pts, volLin, rgb = RGB_VOLUME) {
  if (pts.length < 2) return;
  const sT = _monoSample(pts.map(p => p.x), pts.map(p => p.t), RIB2_SAMPLES);
  const per = (sT.length - 1) / (pts.length - 1);
  const ws = pts.map(p => RIB4_VCB_W[0] + (RIB4_VCB_W[1] - RIB4_VCB_W[0]) * Math.pow(volLin(p), RIB3_VOL_EASE));
  const top = [], bot = [];
  for (let k = 0; k < sT.length; k++) {
    const f = k / per, i0 = Math.min(ws.length - 1, Math.floor(f)), i1 = Math.min(ws.length - 1, i0 + 1), u = f - i0;
    const h = (ws[i0] + (ws[i1] - ws[i0]) * u) / 2;
    const a = sT[Math.max(0, k - 1)], b = sT[Math.min(sT.length - 1, k + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len * h, ny = dx / len * h;
    top.push([sT[k][0] + nx, sT[k][1] + ny]); bot.push([sT[k][0] - nx, sT[k][1] - ny]);
  }
  ctx.beginPath();
  top.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  for (let k = bot.length - 1; k >= 0; k--) ctx.lineTo(bot[k][0], bot[k][1]);
  ctx.closePath();
  ctx.fillStyle = `rgba(${rgb},${RIB4_VCB_ALPHA})`; ctx.fill();
}

CandleStylePrimitive.prototype._drawPlainPlus = function (target, bars, from, to, ts, series, spacing, kind, volR = null, lineW = CTRI_WICK_W) {
  target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
    const w = _candleBodyWidth(spacing, window.devicePixelRatio || 1);
    for (let i = from; i <= to; i++) {
      const b = bars[i];
      if (b?.open == null) continue;
      let x = ts.logicalToCoordinate(i);
      const yH = series.priceToCoordinate(b.high), yL = series.priceToCoordinate(b.low);
      const yO = series.priceToCoordinate(b.open), yC = series.priceToCoordinate(b.close);
      if (x == null || yH == null || yL == null || yO == null || yC == null) continue;
      if (kind === 'ctri') {   // wick line; body = triangles from the cost-basis base to the open and to the close
        // The centre line on a device pixel's centre, so the wick and the tips
        // render crisp rather than smeared across two pixel columns.
        const dpr = window.devicePixelRatio || 1;
        x = (Math.round(x * dpr - 0.5) + 0.5) / dpr;
        const yT = series.priceToCoordinate((b.high + b.low + b.close) / 3);
        if (yT == null) continue;
        const { fill, edge, wick } = _shapeColors(b);
        if (!fill && !edge) continue;
        const half = Math.max(1.5, spacing * CTRI_BASE / 2);
        // The two triangles' union as one outline: a diamond when the open and
        // close lie either side of the level, else the triangle to the farther
        // of them (the nearer one sits inside it).
        const above = Math.min(yO, yC, yT), below = Math.max(yO, yC, yT);
        // Wick and body outline as ONE path, stroked once (round caps and
        // joins): the wick runs to the shape's tips and the outline starts
        // there, so they meet at the same point, at the same width, and
        // can't double up into a brighter seam where they overlap. Each wick
        // stops a cap's radius short of the high / low so its rounded end
        // lands exactly on the extreme.
        const hi = Math.min(yH, yL), lo = Math.max(yH, yL), r = lineW / 2;
        const shape = () => {
          ctx.moveTo(x - half, yT);
          if (above < yT - 0.5) ctx.lineTo(x, above);
          ctx.lineTo(x + half, yT);
          if (below > yT + 0.5) ctx.lineTo(x, below);
          ctx.closePath();
        };
        if (fill) { ctx.beginPath(); shape(); ctx.fillStyle = fill; ctx.fill(); }
        const bc = edge || wick || fill;
        if (bc) {
          ctx.beginPath(); shape();
          if (above - hi > r) { ctx.moveTo(x, above); ctx.lineTo(x, hi + r); }
          if (lo - below > r) { ctx.moveTo(x, below); ctx.lineTo(x, lo - r); }
          ctx.strokeStyle = bc; ctx.lineWidth = lineW;
          ctx.lineJoin = 'round'; ctx.lineCap = 'round';
          ctx.stroke();
          ctx.lineJoin = 'miter'; ctx.lineCap = 'butt';
        }
        continue;
      }
      // terr: dim inside the previous bar's range, solid outside it.
      const p = bars[i - 1];
      const pH = p?.high != null ? series.priceToCoordinate(p.high) : null, pL = p?.low != null ? series.priceToCoordinate(p.low) : null;
      if (pH == null || pL == null) { _plainCandle(ctx, b, x, yH, yL, yO, yC, w); continue; }
      const x0 = x - spacing / 2;
      ctx.save();   // inside: [pH, pL] in pixels (pH above)
      ctx.beginPath(); ctx.rect(x0, pH, spacing, pL - pH); ctx.clip();
      const up = b.close >= b.open, edgeC = b.borderColor ?? (up ? C_UP : C_DOWN), wickC = b.wickColor ?? (up ? C_UP : C_DOWN);
      ctx.globalAlpha = TERR_DIM;   // the faded fill
      _plainCandle(ctx, { ...b, borderColor: C_CLEAR, wickColor: C_CLEAR }, x, yH, yL, yO, yC, w);
      ctx.globalAlpha = TERR_EDGE;  // its border, clear on top
      _plainCandle(ctx, { open: b.open, close: b.close, color: C_CLEAR, borderColor: edgeC, wickColor: C_CLEAR }, x, yH, yL, yO, yC, w);
      ctx.globalAlpha = TERR_WICK_DIM;   // the wick here: faint — ground already covered
      _plainCandle(ctx, { open: b.open, close: b.close, color: C_CLEAR, borderColor: C_CLEAR, wickColor: wickC }, x, yH, yL, yO, yC, w);
      ctx.restore();
      ctx.save();   // outside: above pH and below pL — new prices, the wick bold
      ctx.beginPath(); ctx.rect(x0, 0, spacing, pH); ctx.rect(x0, pL, spacing, mediaSize.height - pL); ctx.clip();
      _plainCandle(ctx, b, x, yH, yL, yO, yC, w, TERR_WICK_NEW);
      ctx.restore();
      _costBox(ctx, series, b, x, w, volR ? volR(i) : null, this._cm._faint);
    }
  });
};

/** The bar's cost-basis level, (H + L + C) / 3: a volume-orange box across its
 * body, its height by the day's volume against its average (volRatio; null →
 * the thinnest). Shared by New territory and Equivolume. */
function _costBox(ctx, series, b, x, w, volRatio, faint) {
  const yT = series.priceToCoordinate((b.high + b.low + b.close) / 3);
  if (yT == null) return;
  // snapped to whole pixels, a clear pixel inside the 1 px outline on
  // each side, so no anti-aliased edge of the tick touches the border
  const gv = volRatio != null ? Math.pow(Math.max(0, Math.min(1, (volRatio - RIB3_VOL_LO) / (RIB3_VOL_HI - RIB3_VOL_LO))), RIB3_VOL_EASE) : 0;
  const th = Math.round(TERR_CB_PX[0] + (TERR_CB_PX[1] - TERR_CB_PX[0]) * gv);
  const bl = Math.round(x - w / 2), br = Math.round(x + w / 2);   // the body's pixel edges
  const x0 = w >= 6 ? bl + 2 : bl, tw = w >= 6 ? (br - 2) - x0 : Math.max(2, br - bl);
  const y0 = Math.round(yT - th / 2);
  if (faint) ctx.globalAlpha = TERR_CB_FAINT;   // faded with the candles (a click)
  ctx.fillStyle = TERR_CB_EDGE;   // a dark edge above and below only, so the orange reads over teal / red bodies
  ctx.fillRect(x0, y0 - 1, tw, 1); ctx.fillRect(x0, y0 + th, tw, 1);
  ctx.fillStyle = `rgba(${RGB_VOLUME},${TERR_CB_ALPHA})`;
  ctx.fillRect(x0, y0, tw, th);
  ctx.globalAlpha = 1;
}

/** Fritsch–Carlson tangents (dy/dx) for a monotone cubic through (xs, ys):
 * no piece overshoots its two ends, so a smoothed line never passes a point's
 * value between neighbours that don't. */
function _monoTangents(xs, ys) {
  const n = xs.length, d = [], m = new Array(n).fill(0);
  if (n < 2) return m;
  for (let k = 0; k < n - 1; k++) d.push((ys[k + 1] - ys[k]) / ((xs[k + 1] - xs[k]) || 1));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let k = 1; k < n - 1; k++) m[k] = d[k - 1] * d[k] <= 0 ? 0 : (d[k - 1] + d[k]) / 2;
  for (let k = 0; k < n - 1; k++) {
    if (d[k] === 0) { m[k] = m[k + 1] = 0; continue; }
    const a = m[k] / d[k], b = m[k + 1] / d[k], q = a * a + b * b;
    if (q > 9) { const t = 3 / Math.sqrt(q); m[k] = t * a * d[k]; m[k + 1] = t * b * d[k]; }
  }
  return m;
}

/** The monotone cubic through (xs, ys), sampled `per` points per gap: [[x, y]]. */
function _monoSample(xs, ys, per) {
  const m = _monoTangents(xs, ys), out = [];
  for (let k = 0; k < xs.length - 1; k++) {
    const h = xs[k + 1] - xs[k];
    for (let j = 0; j < per; j++) {
      const t = j / per, t2 = t * t, t3 = t2 * t;
      out.push([xs[k] + h * t,
        (2 * t3 - 3 * t2 + 1) * ys[k] + (t3 - 2 * t2 + t) * h * m[k] + (-2 * t3 + 3 * t2) * ys[k + 1] + (t3 - t2) * h * m[k + 1]]);
    }
  }
  out.push([xs[xs.length - 1], ys[ys.length - 1]]);
  return out;
}

/** 'ribbon2' style (RIB2_*): glow and control cloud (smoothed), a dot at each close. */
CandleStylePrimitive.prototype._drawRibbon2 = function (target, bars, from, to, ts, series, opts = {}) {
  const runs = [];
  let run = null;
  for (let i = Math.max(0, from - 1); i <= Math.min(bars.length - 1, to + 1); i++) {
    const b = bars[i];
    const x = b?.open == null ? null : ts.logicalToCoordinate(i);
    const p = x == null ? null : { x, i, h: series.priceToCoordinate(b.high), l: series.priceToCoordinate(b.low),
      c: series.priceToCoordinate(b.close), t: series.priceToCoordinate((b.high + b.low + b.close) / 3) };
    if (!p || p.h == null || p.l == null || p.c == null || p.t == null) { run = null; continue; }
    if (!run) runs.push(run = []);
    run.push(p);
  }
  target.useMediaCoordinateSpace(({ context: ctx }) => {
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const band = (top, bot) => {   // fill between two sampled lines (same xs)
      ctx.beginPath();
      top.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      for (let k = bot.length - 1; k >= 0; k--) ctx.lineTo(bot[k][0], bot[k][1]);
      ctx.closePath(); ctx.fill();
    };
    for (const pts of runs) {
      if (pts.length < 2) continue;
      const xs = pts.map(p => p.x);
      const S = key => _monoSample(xs, pts.map(p => p[key]), RIB2_SAMPLES);
      const sT = S('t'), sC = S('c');
      if (opts.lines) { this._ribbonLines(ctx, pts, xs, S, sT, sC, opts); continue; }
      // 1. the glow: rings from the cost basis out to the high / low, each
      //    brighter than the one inside it
      const at = f => [_monoSample(xs, pts.map(p => p.t + (p.h - p.t) * f), RIB2_SAMPLES),
                       _monoSample(xs, pts.map(p => p.t + (p.l - p.t) * f), RIB2_SAMPLES)];
      let [inUp, inDn] = [sT, sT];
      // (opts.color) a gradient along the run: per bar, teal / red by close vs
      // cost basis, its strength by volume — one stop each, blending between.
      const volLin = p => Math.max(0, Math.min(1, ((opts.volR?.(p.i) ?? 1) - RIB3_VOL_LO) / (RIB3_VOL_HI - RIB3_VOL_LO)));
      const volG = p => Math.pow(volLin(p), RIB3_VOL_EASE);    // the dots: exaggerated
      const volW = p => Math.pow(volLin(p), RIB3_W_EASE);      // the colors: gentler
      const grad = opts.color ? (alpha => {
        const x0 = pts[0].x, span = (pts[pts.length - 1].x - x0) || 1;
        const gr = ctx.createLinearGradient(x0, 0, x0 + span, 0);
        for (const p of pts) {
          const w = RIB3_W_MIN + (1 - RIB3_W_MIN) * volW(p);
          gr.addColorStop(Math.max(0, Math.min(1, (p.x - x0) / span)), `rgba(${p.t - p.c >= 0 ? RIB3_UP_RGB : RIB3_DN_RGB},${(alpha * w).toFixed(3)})`);
        }
        return gr;
      }) : null;
      // (the color view) each bar's lean: where its close sits in its range,
      // −1 at the low … +1 at the high (y grows down); full from the top /
      // bottom fifth (|lean| ≥ RIB6_LEAN_FULL), grey at mid-range.
      const leanRGB = p => {
        const rng = p.l - p.h, v = rng > 0 ? ((p.h + p.l) - 2 * p.c) / rng : 0;
        const k = Math.min(1, Math.abs(v) / RIB6_LEAN_FULL);
        const z = (v >= 0 ? RIB6_HI_RGB : RIB6_LO_RGB).split(',').map(Number), gr0 = RIB2_GLOW_RGB.split(',').map(Number);
        return { rgb: z.map((c, j) => Math.round(gr0[j] + (c - gr0[j]) * k)).join(','), k };
      };
      const lean = alpha => {
        const x0 = pts[0].x, span = (pts[pts.length - 1].x - x0) || 1;
        const gr = ctx.createLinearGradient(x0, 0, x0 + span, 0);
        for (const p of pts) {
          const L = leanRGB(p);
          gr.addColorStop(Math.max(0, Math.min(1, (p.x - x0) / span)), `rgba(${L.rgb},${(alpha * (0.45 + 0.55 * L.k)).toFixed(3)})`);
        }
        return gr;
      };
      for (let g = 1; g <= RIB2_GLOW_LAYERS; g++) {
        const [up, dn] = at(g / RIB2_GLOW_LAYERS);
        const alpha = (RIB2_GLOW_ALPHA * g / RIB2_GLOW_LAYERS).toFixed(3);
        if (grad) {   // the color view: two fixed zones — upper (cost basis → high) teal 'overbought', lower (→ low) red 'oversold'
          const za = (+alpha * RIB6_ZONE_GAIN).toFixed(3);
          ctx.fillStyle = `rgba(${RIB6_HI_RGB},${za})`; band(up, inUp);
          ctx.fillStyle = `rgba(${RIB6_LO_RGB},${za})`; band(inDn, dn);
        }
        else {
          ctx.fillStyle = `rgba(${RIB2_GLOW_RGB},${alpha})`;
          band(up, inUp); band(inDn, dn);   // the ring's upper and lower halves
        }
        inUp = up; inDn = dn;
      }
      // 2. the control cloud: close vs cost basis, split where they cross
      //    (y grows downward: close above the cost basis ⇔ c < t)
      const upC = `rgba(38,166,154,${RIB2_CLOUD_ALPHA})`, dnC = `rgba(239,83,80,${RIB2_CLOUD_ALPHA})`;
      if (grad) { ctx.fillStyle = lean(RIB6_CLOUD_ALPHA); band(sC, sT); }   // the lean ribbon: the zone the close leans into
      else if (RIB2_PLAIN_LINE) {   // the plain view: no cloud — just a line through the closes
        ctx.beginPath();
        sC.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.strokeStyle = RIB2_LINE; ctx.lineWidth = RIB2_LINE_W; ctx.stroke();
      }
      else for (let k = 0; k < sC.length - 1; k++) {
        const [x0, c0] = sC[k], [x1, c1] = sC[k + 1], t0 = sT[k][1], t1 = sT[k + 1][1];
        const d0 = t0 - c0, d1 = t1 - c1;   // > 0: close above
        const quad = (xa, ca, ta, xb, cb, tb, col) => {
          ctx.fillStyle = col; ctx.beginPath();
          ctx.moveTo(xa, ca); ctx.lineTo(xb, cb); ctx.lineTo(xb, tb); ctx.lineTo(xa, ta); ctx.closePath(); ctx.fill();
        };
        if (d0 * d1 >= 0) quad(x0, c0, t0, x1, c1, t1, d0 + d1 >= 0 ? upC : dnC);
        else {
          const u = d0 / (d0 - d1), xm = x0 + (x1 - x0) * u, ym = c0 + (c1 - c0) * u;
          quad(x0, c0, t0, xm, ym, ym, d0 > 0 ? upC : dnC);
          quad(xm, ym, ym, x1, c1, t1, d1 > 0 ? upC : dnC);
        }
      }
      // 2b. (the plain view) a white circle at each close reaching its cost
      //     basis (radius |close − cost basis|) — the day's control as a size;
      //     the dot inside it carries the side (teal / red)
      if (!grad && RIB2_PLAIN_LINE && RIB2_CB_CIRCLES) {
        ctx.lineWidth = RIB2_CB_CIRCLE_W;
        for (const p of pts) {
          const r = Math.abs(p.t - p.c);
          if (r < 0.75) continue;
          ctx.strokeStyle = `rgba(240,240,240,${RIB2_CB_CIRCLE_ALPHA})`;   // white (the dot carries the side)
          ctx.beginPath(); ctx.arc(p.x, p.c, r, 0, Math.PI * 2); ctx.stroke();
        }
      }
      // 3. the closes: a dot each, at the bar's centre
      const spacing = pts.length > 1 ? (pts[pts.length - 1].x - pts[0].x) / (pts.length - 1) : 6;
      const r = Math.max(RIB2_DOT_PX[0], Math.min(RIB2_DOT_PX[1], spacing * RIB2_DOT));
      for (const p of pts) {
        let rr = r;
        if (opts.color) {   // the lean's color (as the ribbon); sized by volume
          ctx.fillStyle = `rgb(${leanRGB(p).rgb})`;
 const g = volG(p);
          rr = Math.max(RIB3_DOT_PX[0], Math.min(RIB3_DOT_PX[1], spacing * (RIB3_DOT_MIN + (RIB3_DOT_MAX - RIB3_DOT_MIN) * g)));
        } else {
          ctx.fillStyle = RIB2_CLOSE;
          if (opts.volR) {   // the plain view: the dot teal / red by close vs cost basis, sized by volume, as the color view's
            const g = volG(p);
            rr = Math.max(RIB3_DOT_PX[0], Math.min(RIB3_DOT_PX[1], spacing * (RIB3_DOT_MIN + (RIB3_DOT_MAX - RIB3_DOT_MIN) * g)));
            // monochrome: filled when the close is above the cost basis, a ring when below
            if (p.t - p.c < 0) {
              ctx.strokeStyle = `rgb(${RIB_MONO_RGB})`; ctx.lineWidth = RIB4_RING_W;
              ctx.beginPath(); ctx.arc(p.x, p.c, Math.max(0.5, rr - RIB4_RING_W / 2), 0, Math.PI * 2); ctx.stroke();
              continue;
            }
            ctx.fillStyle = `rgb(${RIB_MONO_RGB})`;
          }
        }
        ctx.beginPath(); ctx.arc(p.x, p.c, rr, 0, Math.PI * 2); ctx.fill();
      }
    }
  });
};

/** The ribbon's lines view (RIB4_*): the high and low curves in grey; the
 * close–cost-basis cloud filled and edged, teal / red per bar by close vs
 * cost basis and its strength by volume (a gradient along the run, as the
 * color view's); a ring at each close, sized by volume. */
CandleStylePrimitive.prototype._ribbonLines = function (ctx, pts, xs, S, sT, sC, opts) {
  const volLin = p => Math.max(0, Math.min(1, ((opts.volR?.(p.i) ?? 1) - RIB3_VOL_LO) / (RIB3_VOL_HI - RIB3_VOL_LO)));
  if (opts.pins) {   // the pins view: no ribbon — per bar a thin wick, a thick stroke close ↔ cost basis, a filled dot (one size) at the close
    const spacing = (pts[pts.length - 1].x - pts[0].x) / (pts.length - 1);
    const bw = Math.max(RIB5_BODY_PX[0], Math.min(RIB5_BODY_PX[1], spacing * RIB5_BODY - 1));
    const rr = Math.max(bw / 2 + RIB5_DOT_OVER, Math.min(RIB5_DOT_MAX, spacing * RIB5_DOT));   // one dot size for every bar
    for (const p of pts) {
      const w = RIB3_W_MIN + (1 - RIB3_W_MIN) * Math.pow(volLin(p), RIB3_W_EASE);
      const bull = p.t - p.c >= 0;   // the close above the cost basis
      const col = `rgba(${opts.mono ?? (bull ? RIB3_UP_RGB : RIB3_DN_RGB)},${Math.min(1, 0.35 + 0.65 * w).toFixed(3)})`;
      // one shape per bar — the wick, the body and the dot as one path filled
      // once (nonzero: overlaps join, never painted twice), so the lines run
      // right into the dot with no gap and no brighter join
      const sw = RIB5_WICK_W, top = Math.min(p.c, p.t), bot = Math.max(p.c, p.t);
      ctx.beginPath();
      ctx.rect(p.x - sw / 2, p.h, sw, p.l - p.h);              // the wick, high → low
      if (bot - top > 0.5) {
        ctx.rect(p.x - bw / 2, top, bw, bot - top);   // the body, close ↔ cost basis…
        ctx.moveTo(p.x + bw / 2, p.t); ctx.arc(p.x, p.t, bw / 2, 0, Math.PI * 2);   // …its cost-basis end rounded
      }
      ctx.moveTo(p.x + rr, p.c); ctx.arc(p.x, p.c, rr, 0, Math.PI * 2);  // the dot
      // Monochrome: no color to tell the side, so a bearish dot (close below
      // the cost basis) is a ring — its inside clipped out of the one shape
      const ring = opts.mono && !bull && rr - RIB5_MONO_RING > 0.5;
      if (ring) {
        ctx.save();
        const hole = new Path2D();
        hole.rect(p.x - rr - 2, p.h - 2, 2 * rr + 4, p.l - p.h + 4);
        hole.moveTo(p.x + rr - RIB5_MONO_RING, p.c); hole.arc(p.x, p.c, rr - RIB5_MONO_RING, 0, Math.PI * 2);
        ctx.clip(hole, 'evenodd');
      }
      ctx.fillStyle = col; ctx.fill('nonzero');
      if (ring) ctx.restore();
    }
    return;
  }
  const x0 = pts[0].x, span = (pts[pts.length - 1].x - x0) || 1;
  const grad = alpha => {
    const gr = ctx.createLinearGradient(x0, 0, x0 + span, 0);
    for (const p of pts) {
      const w = opts.stems ? 1 : RIB3_W_MIN + (1 - RIB3_W_MIN) * Math.pow(volLin(p), RIB3_W_EASE);   // (stems: uniform)
      gr.addColorStop(Math.max(0, Math.min(1, (p.x - x0) / span)), `rgba(${p.t - p.c >= 0 ? RIB3_UP_RGB : RIB3_DN_RGB},${(alpha * w).toFixed(3)})`);
    }
    return gr;
  };
  const line = (smp, alpha, w) => {
    ctx.beginPath();
    smp.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.strokeStyle = grad(alpha); ctx.lineWidth = w; ctx.stroke();
  };
  // the range's edges: plain grey (the wicks carry no side) — or, in the
  // stems view, none: each bar's own wick drawn from its ring instead (below)
  if (!opts.stems) for (const smp of [S('h'), S('l')]) {
    ctx.beginPath();
    smp.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.strokeStyle = `rgba(${RIB2_GLOW_RGB},${RIB4_EDGE_ALPHA})`; ctx.lineWidth = RIB4_EDGE_W; ctx.stroke();
  }
  // the cost-basis line (no filled cloud): the lines view in solid volume
  // orange — the day's estimated average price (its cost basis; not the
  // most-traded price, which daily bars can't show);
  // the stems view teal / red by control, running through every bar's wick
  if (opts.stems) line(sT, RIB4_CB_ALPHA, RIB4_CB_W);
  else {
    _volCostLine(ctx, pts, volLin, RIB_MONO_RGB);   // monochrome
  }
  // the closes: a ring each, sized (and strengthened) by volume
  const spacing = (pts[pts.length - 1].x - pts[0].x) / (pts.length - 1);
  ctx.lineWidth = RIB4_RING_W;
  for (const p of pts) {
    // (the stems view: one uniform strength — volume shows in the ring's size alone)
    const g = Math.pow(volLin(p), RIB3_VOL_EASE), w = opts.stems ? 1 : RIB3_W_MIN + (1 - RIB3_W_MIN) * Math.pow(volLin(p), RIB3_W_EASE);
    const rr = Math.max(RIB3_DOT_PX[0], Math.min(RIB3_DOT_PX[1], spacing * (RIB3_DOT_MIN + (RIB3_DOT_MAX - RIB3_DOT_MIN) * g)));
    if (opts.stems) {   // the stems view: the wick, teal / red like its ring, straight up to the high and down to the low
      ctx.strokeStyle = `rgba(${p.t - p.c >= 0 ? RIB3_UP_RGB : RIB3_DN_RGB},${(RIB4_STEM_ALPHA * w).toFixed(3)})`; ctx.lineWidth = RIB4_STEM_W;
      ctx.beginPath();
      if (p.c - rr - p.h > 0.5) { ctx.moveTo(p.x, p.h); ctx.lineTo(p.x, p.c - rr); }
      if (p.l - (p.c + rr) > 0.5) { ctx.moveTo(p.x, p.c + rr); ctx.lineTo(p.x, p.l); }
      ctx.stroke();
      ctx.lineWidth = RIB4_RING_W;
    }
    const a = Math.min(1, 0.35 + 0.65 * w).toFixed(3);
    if (!opts.stems) {   // the lines view, monochrome: a filled dot when the close is above the cost basis, a ring when below
      ctx.beginPath(); ctx.arc(p.x, p.c, rr, 0, Math.PI * 2);
      if (p.t - p.c >= 0) { ctx.fillStyle = `rgba(${RIB_MONO_RGB},${a})`; ctx.fill(); }
      else { ctx.strokeStyle = `rgba(${RIB_MONO_RGB},${a})`; ctx.stroke(); }
      continue;
    }
    ctx.strokeStyle = `rgba(${p.t - p.c >= 0 ? RIB3_UP_RGB : RIB3_DN_RGB},${a})`;
    ctx.beginPath(); ctx.arc(p.x, p.c, rr, 0, Math.PI * 2); ctx.stroke();
  }
};

/** 'tri' style (TRI_*): the body a line open → close; the wick on the
 * candle's own side a filled triangle pointing in at the body — an up
 * candle's lower wick (its base at the low), a down candle's upper wick (at
 * the high), its tip on the body's end — and the other wick the same shape
 * as a hollow loop (outlined only); in the bar's colors (its edge,
 * else wick / fill), so the Shift+K colorings carry over. */
/** Triangles' click views 1 … 4 (see TRI_VIEW_KEY): weight and arrow. The
 * weight is the wick ahead of the move (over an up candle, under a down
 * one): a filled domed wedge from the body's end to the extreme. The other
 * wick: a thin line from the body's end to the extreme, ending in a dot. Pieces drawn apart, in the bar's colors. (The
 * original view puts its filled wedge on the other side.) */
CandleStylePrimitive.prototype._drawTriViews = function (target, bars, from, to, ts, series, spacing, view, volR = null) {
  target.useMediaCoordinateSpace(({ context: realCtx }) => {
    // Faded (a click): each fish's parts overlap (body, head, necks, fin,
    // crossbar), so see-through colors per part stacked unevenly. Instead the
    // fish are drawn opaque on a layer of their own, then laid down at one
    // even strength (TRI_FADE_ALPHA).
    const faded = !!this._cm?._faint;
    let ctx = realCtx, layer = null;
    if (faded) {
      layer = document.createElement('canvas');
      layer.width = realCtx.canvas.width; layer.height = realCtx.canvas.height;
      ctx = layer.getContext('2d');
      ctx.setTransform(realCtx.getTransform());
    }
    const opq = c => (faded && c ? c.replace(/rgba\(([^,]+),([^,]+),([^,]+),[^)]*\)/, 'rgb($1,$2,$3)') : c);
    const colorsOf = b => { const k = _shapeColors(b); return { fill: opq(k.fill), edge: opq(k.edge), wick: opq(k.wick) }; };
    const bw0 = Math.max(TRI_BODY_PX[0], Math.min(TRI_BODY_PX[1], spacing * TRI_BODY));
    const fullHalf0 = Math.max(bw0 / 2, spacing * TRI_BASE / 2);
    // One glyph (view 9 wraps it in its italic / ligature transform, below).
    const glyph = i => {
      // views 6 / 7: the glyph's weight by the day's volume (else regular — 8 is 7 in one weight)
      const weighted = view === 6 || view === 7;
      const vr = weighted && volR ? volR(i) : 1;
      const wt = weighted ? (vr < TRI_W_LIGHT ? 'light' : vr >= TRI_W_BOLD ? 'bold' : 'regular') : 'regular';
      const ws = TRI_WEIGHTS[wt];
      const bw = Math.max(1.5, bw0 * ws), tip = bw / 2, fullHalf = Math.max(bw / 2, fullHalf0 * TRI_HEADS[wt]);
      const capPx = Math.max(1, TRI_CAP_PX * ws), hairPx = Math.max(0.75, ws), closePx = Math.max(1.5, TRI_CLOSE_PX * ws);
      const b = bars[i];
      if (b?.open == null) return;
      const x = ts.logicalToCoordinate(i);
      const yH = series.priceToCoordinate(b.high), yL = series.priceToCoordinate(b.low);
      const yO = series.priceToCoordinate(b.open), yC = series.priceToCoordinate(b.close);
      if (x == null || yH == null || yL == null || yO == null || yC == null) return;
      const { fill, edge } = colorsOf(b);
      const solid = fill ?? edge, line = edge ?? fill;
      if (!solid) return;
      const up = b.close >= b.open, range = Math.max(1e-9, yL - yH);
      const yTop = Math.min(yO, yC), yBot = Math.max(yO, yC) + (Math.abs(yC - yO) < 1 ? 1 : 0);
      // the filled weight on the wick ahead of the move (over a teal candle,
      // under a red one), the arrow on the wick behind it — [body end, extreme, outward sign]
      const yT = view >= 5 ? series.priceToCoordinate((b.high + b.low + b.close) / 3) : null;
      // (view 5: the weight starts at the bar's cost basis, not the body's end)
      const base  = yT != null ? (up ? [yT, yH, -1] : [yT, yL, 1]) : up ? [yTop, yH, -1] : [yBot, yL, 1];
      const reach = up ? [yBot, yL, 1] : [yTop, yH, -1];
      const share = w => Math.abs(w[1] - w[0]) / range;
      const plain = w => view >= 3 && share(w) < TRI_MIN_SHARE;   // too small to mean much: a plain line
      // Everything softened: the body a rounded bar, the lines round-ended,
      // the weight's corners eased (_softCorner, as the original view's).
      ctx.fillStyle = solid;
      ctx.beginPath(); ctx.roundRect(x - bw / 2, yTop, bw, yBot - yTop, Math.min(TRI_BODY_R, (yBot - yTop) / 2)); ctx.fill();   // the body (view 5's weight may lie over part of it)
      // where a thin line leaves the body: a short curved taper from the body's
      // width down to the line's (a fillet), so the two flow into each other
      const neck = (yEnd, sg, px, len) => {
        const L = Math.min(bw * TRI_NECK, len * 0.4), hp = px / 2, hb = bw / 2;
        if (L < 1 || hb - hp < 0.3) return;
        ctx.beginPath();
        ctx.moveTo(x - hb, yEnd);
        ctx.quadraticCurveTo(x - hp, yEnd, x - hp, yEnd + sg * L);
        ctx.lineTo(x + hp, yEnd + sg * L);
        ctx.quadraticCurveTo(x + hp, yEnd, x + hb, yEnd);
        ctx.closePath(); ctx.fill();
      };
      const wickLine = (w, px) => {   // a round-ended line from w[0] to w[1] (its caps kept inside those ends)
        const len = Math.abs(w[1] - w[0]);
        if (len <= 0.5) return;
        const sg = Math.sign(w[1] - w[0]), c = Math.min(px / 2, len / 2);
        ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = px; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x, w[0] + sg * c); ctx.lineTo(x, w[1] - sg * c); ctx.stroke();
        ctx.lineCap = 'butt';
      };
      // (view 5 +: when the head starts beyond the body's end — a teal day closing
      // below its cost basis, a red one above it — a thin line joins the two,
      // so the head never floats free of the stem)
      if (yT != null) {
        const bodyEnd = up ? yTop : yBot, beyond = up ? yT < bodyEnd - 0.5 : yT > bodyEnd + 0.5;
        if (beyond) { ctx.fillStyle = line; wickLine([bodyEnd, yT], capPx); neck(bodyEnd, up ? -1 : 1, capPx, Math.abs(yT - bodyEnd)); }
      }
      // the base: a filled domed wedge (width by its share of the range from view 2)
      if (Math.abs(base[1] - base[0]) > 0.5) {
        if (plain(base)) { ctx.fillStyle = line; wickLine(base, hairPx); if (view < 5) neck(base[0], base[2], hairPx, Math.abs(base[1] - base[0])); }
        else {
          const k = view >= 2 ? Math.max(TRI_SIG_MIN, Math.min(1, share(base) / TRI_SIG_FULL)) : 1;
          const half = Math.max(tip, fullHalf * k), [y0, y1, sg] = base;
          const d = Math.min(half * TRI_ROUND, Math.abs(y1 - y0) * 0.45), kk = half * TRI_SOFT;
          const P = (px, py) => ({ x: px, y: py });
          const A = P(x - tip, y0), B = P(x + tip, y0), C = P(x + half, y1 - sg * d), D = P(x - half, y1 - sg * d), Q = P(x, y1 + sg * d);
          ctx.beginPath();
          ctx.moveTo(x, y0);
          _softCorner(ctx, B, A, C, kk);
          const T = _softCorner(ctx, C, B, Q, kk);
          ctx.quadraticCurveTo(x, 2 * y1 - T.y, 2 * x - T.x, T.y);   // the dome, still peaking on the extreme
          _softCorner(ctx, D, Q, A, kk);
          _softCorner(ctx, A, D, B, kk);
          ctx.closePath();
          ctx.fillStyle = solid; ctx.fill();
        }
      }
      // the other wick: a thin line out to the extreme, a dot there
      if (Math.abs(reach[1] - reach[0]) > 0.5) {
        const r = Math.max(TRI_DOT_PX[0], Math.min(TRI_DOT_PX[1], fullHalf0 * TRI_DOT)) * (weighted ? Math.sqrt(ws) : 1);
        // view 5: the dot speaks for the winning side, as the weight does —
        // filled when this failed probe stayed shy of the previous bar's cost
        // basis (the winners held firm), a hollow ring when it crossed it (a
        // teal candle's low under it, a red one's high over it: their footing
        // gave way before they won it back) — the line stopping at the ring's edge
        const pb = bars[i - 1], tPrev = pb?.high != null ? (pb.high + pb.low + pb.close) / 3 : null;
        const dot = !plain(reach), hollow = dot && view >= 5 && tPrev != null && (up ? b.low < tPrev : b.high > tPrev);
        const [y0, y1, sg] = reach;
        // views 5 +: a tail fin instead of the dot — a forked fin flaring out to
        // the extreme (its tips on it), heavy (filled) or light (outlined)
        const finW = Math.max(TRI_FIN_PX[0], Math.min(TRI_FIN_PX[1], fullHalf0 * TRI_FIN_W)) * (weighted ? Math.sqrt(ws) : 1) * (hollow ? 1 : TRI_FIN_HEAVY);
        const finH = Math.min(finW * TRI_FIN_H, Math.abs(y1 - y0) * 0.6);
        const fin = dot && view >= 5 && finH >= 2;
        // (with a fin, the line runs on into it past its joint, so the two connect)
        const yEnd = fin ? y1 - sg * finH * TRI_FIN_JOIN : hollow ? y1 - sg * r : y1;
        ctx.fillStyle = line;
        if (Math.abs(yEnd - y0) > 0.5) {
          wickLine([y0, yEnd], plain(reach) ? hairPx : capPx);
          neck(y0, sg, plain(reach) ? hairPx : capPx, Math.abs(yEnd - y0));
        }
        if (fin && hollow) {   // light: a plain solid triangle — its point on the tail line, its base on the extreme (no fork)
          const ay = y1 - sg * finH;
          ctx.beginPath();
          ctx.moveTo(x, ay); ctx.lineTo(x - finW, y1); ctx.lineTo(x + finW, y1); ctx.closePath();
          ctx.lineJoin = 'round'; ctx.fill();
          ctx.strokeStyle = line; ctx.lineWidth = 0.8; ctx.stroke();   // (a hairline edge softens its points)
          ctx.lineJoin = 'miter';
        } else if (fin) {   // heavy: the whole forked fin, filled
          const ay = y1 - sg * finH, ny = y1 - sg * finH * TRI_FIN_FORK;
          ctx.beginPath();
          ctx.moveTo(x, ay);                                            // where it joins the tail line
          ctx.quadraticCurveTo(x - finW * 0.35, y1 - sg * finH * 0.45, x - finW, y1);   // the near lobe, flaring out…
          ctx.lineTo(x, ny);                                            // …the fork's notch…
          ctx.lineTo(x + finW, y1);                                     // …the far lobe
          ctx.quadraticCurveTo(x + finW * 0.35, y1 - sg * finH * 0.45, x, ay);
          ctx.closePath();
          ctx.lineJoin = 'round';
          ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = 0.8; ctx.stroke();   // (a hairline edge softens the filled fin's points)
          ctx.lineJoin = 'miter';
        } else if (dot) {
          ctx.beginPath(); ctx.arc(x, y1, hollow ? r - 0.6 : r, 0, Math.PI * 2);
          if (hollow) { ctx.strokeStyle = line; ctx.lineWidth = Math.max(1, 1.2 * ws); ctx.stroke(); }
          else ctx.fill();
        }
      }
      if (view >= 4) {   // the close: a crossbar longer than the widest balloon (its ends always clear of it), round-ended
        const h = fullHalf0 * TRI_HEADS.bold + TRI_CLOSE_OVER;   // past the widest any head can be
        ctx.strokeStyle = line; ctx.lineWidth = closePx; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x - h, yC); ctx.lineTo(x + h, yC); ctx.stroke();
        // view 7: serifs — when the close is beyond the previous bar's high
        // (low), short flicks at the crossbar's ends swept BACK, away from that
        // direction, like a swimming fish's side fins (down on an upside
        // breakout, up on a downside one)
        const pb2 = bars[i - 1];
        if (view >= 7 && pb2?.high != null && (b.close > pb2.high || b.close < pb2.low)) {
          const sd = b.close > pb2.high ? 1 : -1, sl = TRI_SERIF_PX * Math.max(0.8, Math.sqrt(ws));
          ctx.beginPath();
          ctx.moveTo(x - h, yC); ctx.lineTo(x - h, yC + sd * sl);
          ctx.moveTo(x + h, yC); ctx.lineTo(x + h, yC + sd * sl);
          ctx.stroke();
        }
        ctx.lineCap = 'butt';
      }
    };
    // View 9's ligature groups, both ways (tuck[i]: −1 left, +1 right, 0 both
    // or neither). Left: an inside chain — every day after a mother bar still
    // within her high–low tucks left toward her. Right: an engulfed chain —
    // going back from an outside day, every earlier day still within its
    // high–low tucks right toward it. Each chain at most TRI_LIG_MAX days.
    const tuck = new Map(), lig = new Set();
    if (view === 9 || view === 7 || view === 10 || view === 11) {   // (every mode)
      const within = (j, k) => bars[j]?.high != null && bars[k]?.high != null && bars[j].high <= bars[k].high && bars[j].low >= bars[k].low;
      const lo = Math.max(1, from - TRI_LIG_MAX - 1), hi = Math.min(bars.length - 2, to + TRI_LIG_MAX + 1);
      let m = null, n = 0;
      for (let j = lo; j <= hi + 1; j++) {   // inside chains
        if (bars[j]?.open == null) { m = null; continue; }
        if (m != null && n < TRI_LIG_MAX && within(j, m)) n++;
        else if (within(j, j - 1)) { m = j - 1; n = 1; }
        else { m = null; continue; }
        tuck.set(j, -1); lig.add(j);
      }
      let e = null; n = 0;
      for (let j = hi; j >= lo; j--) {       // engulfed chains
        if (bars[j]?.open == null || bars[j + 1]?.open == null) { e = null; continue; }
        if (e != null && n < TRI_LIG_MAX && within(j, e)) n++;
        else if (within(j, j + 1)) { e = j + 1; n = 1; }
        else { e = null; continue; }
        tuck.set(j, tuck.has(j) ? 0 : 1); lig.add(j);   // pulled both ways: narrower, unmoved
      }
    }
    for (let i = from; i <= to; i++) {
      // view 9 — the candle font's italic and ligatures: a gap day (opened at
      // least TRI_GAP_SHARE of the previous bar's range away from its close)
      // gets its bubbles (below); an inside day (its high and low within the
      // previous bar's) is set narrower and tucked toward that bar's glyph
      const pb = bars[i - 1], b = bars[i];
      const x = (view === 9 || view === 7 || view === 10 || view === 11) && b?.open != null && pb?.high != null ? ts.logicalToCoordinate(i) : null;
      if (x == null) { glyph(i); continue; }
      const gap = Math.abs(b.open - pb.close) >= TRI_GAP_SHARE * Math.max(1e-9, pb.high - pb.low);
      const grouped = lig.has(i), dir = tuck.get(i) ?? 0;
      if (!gap && !grouped) { glyph(i); continue; }
      ctx.save();
      if (grouped) {   // narrower, nudged toward its group's anchor bar (left to a mother bar, right to an outside day)
        ctx.translate(x + dir * spacing * TRI_LIG_SHIFT, 0); ctx.scale(TRI_LIG_SCALE, 1); ctx.translate(-x, 0);
      }
      glyph(i);
      ctx.restore();
      if (gap) {
        const { fill, edge } = colorsOf(b), col = edge ?? fill;
        if (col) {
          ctx.fillStyle = col; ctx.strokeStyle = col;
          const gapUp = b.open > pb.close;
          {   // bubbles: on the fish's own column, BEHIND the jump — under it after a gap up, over it after a gap down, the push that sent it — shrinking away from it, more the bigger the gap; following the glyph when a ligature tucks it
            const y0 = series.priceToCoordinate(pb.close), y1 = series.priceToCoordinate(b.open);
            const yE = series.priceToCoordinate(gapUp ? b.low : b.high);
            const xg = x + (grouped ? dir * spacing * TRI_LIG_SHIFT : 0);
            if (y0 != null && y1 != null && yE != null) {
              const bd = gapUp ? 1 : -1;   // the bubbles' way: down under a gap up, up over a gap down
              const nb = Math.max(2, Math.min(TRI_BUBBLE_MAX, Math.floor(Math.abs(y1 - y0) / TRI_BUBBLE_GAP)));
              let y = yE + bd * (TRI_BUBBLE_OFF + TRI_BUBBLE_PX[1]);
              for (let k = 0; k < nb; k++) {
                const t = nb > 1 ? k / (nb - 1) : 0, r = TRI_BUBBLE_PX[1] - (TRI_BUBBLE_PX[1] - TRI_BUBBLE_PX[0]) * t;
                ctx.beginPath(); ctx.arc(xg, y, r, 0, Math.PI * 2); ctx.fill();
                y += bd * TRI_BUBBLE_STEP;
              }
            }
          }
        }
      }
    }
    if (layer) {   // the faded fish, laid down at one strength
      realCtx.save();
      realCtx.setTransform(1, 0, 0, 1, 0, 0);
      realCtx.globalAlpha = TRI_FADE_ALPHA;
      realCtx.drawImage(layer, 0, 0);
      realCtx.restore();
    }
  });
};
CandleStylePrimitive.prototype._drawTriangles = function (target, bars, from, to, ts, series, spacing) {
  target.useMediaCoordinateSpace(({ context: ctx }) => {
    const bw = Math.max(TRI_BODY_PX[0], Math.min(TRI_BODY_PX[1], spacing * TRI_BODY));
    for (let i = from; i <= to; i++) {
      const b = bars[i];
      if (b?.open == null) continue;
      const x = ts.logicalToCoordinate(i);
      const yH = series.priceToCoordinate(b.high), yL = series.priceToCoordinate(b.low);
      const yO = series.priceToCoordinate(b.open), yC = series.priceToCoordinate(b.close);
      if (x == null || yH == null || yL == null || yO == null || yC == null) continue;
      const { fill, edge } = _shapeColors(b);
      if (!fill && !edge) continue;
      const yTop = Math.min(yO, yC), yBot = Math.max(yO, yC) + (Math.abs(yC - yO) < 1 ? 1 : 0);
      // One outline — upper wedge, body line, lower wedge — each wedge
      // narrowing to the body line's width, so the line runs straight into it;
      // filled in the body color, bordered in the edge color (so faded
      // candles read as the plain ones do: see-through fill, clear outline).
      const half = Math.max(bw / 2, spacing * TRI_BASE / 2), tip = bw / 2;
      // The wick on the candle's own side a solid wedge — an up candle's
      // lower wick (buyers pushed it back up), a down candle's upper one —
      // the other the same wedge as a hollow loop. The whole candle is ONE
      // shape: both wedges and the body line in a single outline, with the
      // loop's opening as a second contour inside it. Filled once (even-odd,
      // so the opening stays empty) and bordered once — no seams, no
      // overlapping paint, and a faded candle's loop is the same see-through
      // fill and clear border as the rest of it.
      const up = b.close >= b.open;
      const upW = yTop - yH > 0.5, loW = yL - yBot > 0.5;
      // Each wedge's wide end a dome, not a flat cap: its peak exactly at the
      // high (low) in the middle, its corners dropped dU (dL) toward the body —
      // a quadratic with its control as far past the extreme as the corners
      // sit inside it peaks right on the extreme, never past it.
      const dU = Math.min(half * TRI_ROUND, (yTop - yH) * 0.45), dL = Math.min(half * TRI_ROUND, (yL - yBot) * 0.45);
      // Every corner softened (_softCorner): where a wedge meets the line,
      // and where its sides meet the dome — TRI_SOFT of the half-base.
      const k = half * TRI_SOFT, ym = (yTop + yBot) / 2;
      const P = (px, py) => ({ x: px, y: py }), M = P(x + tip, ym), Ml = P(x - tip, ym);
      ctx.beginPath();
      ctx.moveTo(M.x, M.y);
      if (loW) {
        const MR = P(x + tip, yBot), DR = P(x + half, yL - dL), Q = P(x, yL + dL), DL = P(x - half, yL - dL), ML = P(x - tip, yBot);
        _softCorner(ctx, MR, M, DR, k);
        const T = _softCorner(ctx, DR, MR, Q, k);
        ctx.quadraticCurveTo(x, 2 * yL - T.y, 2 * x - T.x, T.y);   // the dome, still peaking on the low
        _softCorner(ctx, DL, Q, ML, k);
        _softCorner(ctx, ML, DL, Ml, k);
      } else { ctx.lineTo(x + tip, yBot); ctx.lineTo(x - tip, yBot); }
      if (upW) {
        const NL = P(x - tip, yTop), CL = P(x - half, yH + dU), Q = P(x, yH - dU), CR = P(x + half, yH + dU), NR = P(x + tip, yTop);
        _softCorner(ctx, NL, Ml, CL, k);
        const T = _softCorner(ctx, CL, NL, Q, k);
        ctx.quadraticCurveTo(x, 2 * yH - T.y, 2 * x - T.x, T.y);   // the dome, still peaking on the high
        _softCorner(ctx, CR, Q, NR, k);
        _softCorner(ctx, NR, CR, M, k);
      } else { ctx.lineTo(x - tip, yTop); ctx.lineTo(x + tip, yTop); }
      ctx.closePath();
      if (up ? upW : loW) _triLoopHole(ctx, x, up ? yTop : yBot, up ? yH : yL, up ? 1 : -1, half, tip, up ? dU : dL, bw, k);
      if (fill) { ctx.fillStyle = fill; ctx.fill('evenodd'); }
      if (edge && edge !== fill) { ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.lineJoin = 'round'; ctx.stroke(); ctx.lineJoin = 'miter'; }
      else if (!fill && edge) { ctx.fillStyle = edge; ctx.fill('evenodd'); }
    }
  });
};

/** The Triangles loop's opening, added to the current path as its own
 * contour: the wedge from the body's end yE out to the extreme yX (sg +1: it
 * rises from yE to a high above, −1: it hangs to a low below), shrunk inward
 * by the band width t on every side — its sides parallel to the wedge's, so
 * the band is equally thick all round, its point where those two offset
 * sides meet, its dome t inside the outer dome. It shrinks smoothly to
 * nothing as the wedge gets small, rather than switching off at a size. */
function _triLoopHole(ctx, x, yE, yX, sg, half, tip, d, t, k = 0) {
  // Local coordinates: lx across (0 = the candle's middle), u out from the
  // body's end toward the extreme; y = yE − sg·u.
  const L = sg * (yE - yX), uc = L - d;   // the extreme, the dome's corners
  const wx = half - tip, wu = uc, wl = Math.hypot(wx, wu);
  if (wx <= 0 || wl <= 0) return;
  // The right side, offset t inward (its inward normal is (−wu, wx)/wl).
  const qx = tip - t * wu / wl, qu = t * wx / wl;
  const at = u => qx + (u - qu) * wx / wu;   // the offset side's lx at height u
  const uApex = qu - qx * wu / wx;           // where it reaches the middle
  const uHc = uc - t * 0.5;                  // the opening's corners, just below the outer ones
  const xHc = at(uHc);
  if (!(xHc > 0.25) || uHc - uApex < 0.5) return;   // no room left inside
  const uPeak = Math.max(uHc, L - t), uCtl = 2 * uPeak - uHc;
  const Y = u => yE - sg * u;
  // Its corners softened as the outline's are (by k, a little less).
  const A = { x, y: Y(uApex) }, R = { x: x + xHc, y: Y(uHc) }, Q = { x, y: Y(uCtl) }, Lc = { x: x - xHc, y: Y(uHc) };
  const kh = k * 0.7;
  ctx.moveTo((A.x + R.x) / 2, (A.y + R.y) / 2);
  const T = _softCorner(ctx, R, A, Q, kh);
  ctx.quadraticCurveTo(x, 2 * Y(uPeak) - T.y, 2 * x - T.x, T.y);
  _softCorner(ctx, Lc, Q, A, kh);
  _softCorner(ctx, A, Lc, R, kh);
  ctx.closePath();
}

/** A softened corner at V on the current path, coming from A and leaving
 * toward B: a line to k short of V, then a quadratic with V as its control
 * to k along toward B (k at most 45% of either side). Returns that end. */
function _softCorner(ctx, V, A, B, k) {
  const ax = A.x - V.x, ay = A.y - V.y, bx = B.x - V.x, by = B.y - V.y;
  const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
  const kk = Math.min(k, la * 0.45, lb * 0.45);
  if (!(kk > 0.05)) { ctx.lineTo(V.x, V.y); return { x: V.x, y: V.y }; }
  const tin = { x: V.x + ax / la * kk, y: V.y + ay / la * kk }, tout = { x: V.x + bx / lb * kk, y: V.y + by / lb * kk };
  ctx.lineTo(tin.x, tin.y);
  ctx.quadraticCurveTo(V.x, V.y, tout.x, tout.y);
  return tout;
}

/** The wave's cubic for one bar, over t ∈ [0, 1] across its slot. A cubic
 * whose turns are at t1 < t2 with values y1, y2 is exactly
 *   y(t) = y1 + (y2 − y1) · S((t − t1) / D),  S(u) = 3u² − 2u³,  D = t2 − t1
 * — flat at both turns, between them only. Beyond them S runs back toward
 * the middle, so it meets the open at t = 0 for one u0 ∈ [−½, 0]
 * (S(u0) = fo, the open's place from y1 to y2) and the close at t = 1 for one
 * u1 ∈ [1, 1½] (S(u1) = fc); then D = 1 / (u1 − u0), t1 = −u0 · D.
 * fo, fc ∈ [0, 1]. Returns { t1, D }. */
function _waveTurns(fo, fc) {
  const S = u => u * u * (3 - 2 * u);
  const solve = (lo, hi, f, rising) => {   // S is monotone on [lo, hi]
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2;
      if ((S(mid) < f) === rising) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  };
  const u0 = solve(-0.5, 0, Math.min(1, Math.max(0, fo)), false);   // S falls from 1 to 0 on [−½, 0]
  const u1 = solve(1, 1.5, Math.min(1, Math.max(0, fc)), false);    // …and from 1 to 0 on [1, 1½]
  const D = 1 / (u1 - u0);
  return { t1: -u0 * D, D };
}

/** 'wave': each bar one cubic (_waveTurns) — up day open → low → high →
 * close, down day open → high → low → close — drawn as a thin line across its
 * slot (WAVE_THIN), in the bar's colors (its edge, else wick / fill). */
CandleStylePrimitive.prototype._drawWave = function (target, bars, from, to, ts, series, spacing) {
  target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
    ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
    for (let i = from; i <= to; i++) {
      const b = bars[i];
      if (b?.open == null) continue;
      const x = ts.logicalToCoordinate(i);
      const up = b.close >= b.open;
      const [p1, p2] = up ? [b.low, b.high] : [b.high, b.low];
      const y1 = series.priceToCoordinate(p1), y2 = series.priceToCoordinate(p2);
      const yO = series.priceToCoordinate(b.open), yC = series.priceToCoordinate(b.close);
      if (x == null || y1 == null || y2 == null || yO == null || yC == null) continue;
      const pick = [b.borderColor, b.wickColor, b.color].find(c => c && c !== C_CLEAR);
      const color = pick ?? (b.borderColor == null && b.wickColor == null && b.color == null ? (up ? C_UP : C_DOWN) : null);
      if (!color) continue;
      const xl = x - spacing / 2, xr = x + spacing / 2;
      ctx.save();
      ctx.beginPath(); ctx.rect(xl, 0, spacing, mediaSize.height); ctx.clip();
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(WAVE_THIN_PX[0], Math.min(WAVE_THIN_PX[1], spacing * WAVE_THIN));
      ctx.beginPath();
      if (Math.abs(y2 - y1) < 0.5) { ctx.moveTo(xl, yO); ctx.lineTo(xr, yC); }   // no range: a flat line
      else {
        const { t1, D } = _waveTurns((yO - y1) / (y2 - y1), (yC - y1) / (y2 - y1));
        for (let k = 0; k <= WAVE_SAMPLES; k++) {
          const t = k / WAVE_SAMPLES, u = (t - t1) / D;
          const y = y1 + (y2 - y1) * u * u * (3 - 2 * u);
          if (k === 0) ctx.moveTo(xl + t * spacing, y); else ctx.lineTo(xl + t * spacing, y);
        }
      }
      ctx.stroke();
      ctx.restore();
    }
  });
};

/** Wave + cost basis's lines view (WAVE_SET, WAVEL_*): each bar a simulated
 * lower-timeframe path in straight legs — open → the extreme nearer the open
 * → the cost basis, a flat pause there (its length and weight by volume) →
 * the other extreme → the close — the legs' widths in the slot by their
 * travel; in the bar's colors. */
CandleStylePrimitive.prototype._drawWaveLines = function (target, bars, from, to, ts, series, spacing, volR) {
  target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let i = from; i <= to; i++) {
      const b = bars[i];
      if (b?.open == null) continue;
      const x = ts.logicalToCoordinate(i);
      const yH = series.priceToCoordinate(b.high), yL = series.priceToCoordinate(b.low);
      const yO = series.priceToCoordinate(b.open), yC = series.priceToCoordinate(b.close);
      const yT = series.priceToCoordinate((b.high + b.low + b.close) / 3);
      if (x == null || yH == null || yL == null || yO == null || yC == null || yT == null) continue;
      const up = b.close >= b.open;
      const pick = [b.borderColor, b.wickColor, b.color].find(c => c && c !== C_CLEAR);
      const color = pick ?? (b.borderColor == null && b.wickColor == null && b.color == null ? (up ? C_UP : C_DOWN) : null);
      if (!color) continue;
      // the extreme nearer the open first (as a tick simulator would); a tie goes the day's way (an up day dips first)
      const dHi = Math.abs(yO - yH), dLo = Math.abs(yO - yL);
      const lowFirst = dLo < dHi || (dLo === dHi && up);
      const e1 = lowFirst ? yL : yH, e2 = lowFirst ? yH : yL;
      const r = volR(i), g = Math.pow(Math.max(0, Math.min(1, (r - RIB3_VOL_LO) / (RIB3_VOL_HI - RIB3_VOL_LO))), RIB3_VOL_EASE);
      const dwell = WAVEL_DWELL[0] + (WAVEL_DWELL[1] - WAVEL_DWELL[0]) * g;
      const legs = [Math.abs(e1 - yO), Math.abs(yT - e1), Math.abs(e2 - yT), Math.abs(yC - e2)];
      const tot = legs.reduce((a, c) => a + c, 0);
      const xl = x - spacing / 2, W = spacing, move = W * (1 - dwell);
      const share = k => tot > 0 ? move * legs[k] / tot : move / 4;
      let xx = xl;
      const P = [[xx, yO]];
      xx += share(0); P.push([xx, e1]);
      xx += share(1); P.push([xx, yT]);
      const d0 = xx; xx += W * dwell; const d1 = xx; P.push([xx, yT]);
      xx += share(2); P.push([xx, e2]);
      xx += share(3); P.push([xx, yC]);
      const legW = Math.max(WAVEL_W_PX[0], Math.min(WAVEL_W_PX[1], spacing * WAVE_THIN));
      const path = () => { ctx.beginPath(); P.forEach(([px, py], k) => (k ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); };
      ctx.strokeStyle = color;
      ctx.save();
      ctx.beginPath(); ctx.rect(xl, 0, spacing, mediaSize.height); ctx.clip();
      ctx.lineWidth = legW; path(); ctx.stroke();
      // the pause at the cost basis, heavier by the day's volume
      ctx.lineWidth = WAVEL_DWELL_PX[0] + (WAVEL_DWELL_PX[1] - WAVEL_DWELL_PX[0]) * g;
      ctx.beginPath(); ctx.moveTo(d0, yT); ctx.lineTo(d1, yT); ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.restore();
    }
  });
};

/** Wave's modelled tape (WAVE_SET 'model', VMT_*): the candle-profile model as one continuous ribbon on a volume clock. */
CandleStylePrimitive.prototype._drawModelTape = function (target, bars, from, to, ts, series, spacing, volR, fade = 1) {
  const faded = fade === 1 && !!this._cm._faint;   // Wave's faded view (Monochrome passes its own fade, already opaque)
  if (faded) fade = VMT_FAINT;
  // The whole visible stretch as ONE ribbon: every day's modelled path on its
  // volume clock, joined close → next open, its thickness the chop the
  // trading made at each price — eased along the whole stream so it flows
  // through day boundaries instead of pinching at them. Drawn opaque on its
  // own layer and faded whole (no darker seams), colored day by day with a
  // short blend at each boundary.
  target.useBitmapCoordinateSpace(({ context: out, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
    const cv = this._vmtLayer && this._vmtLayer.width === bitmapSize.width && this._vmtLayer.height === bitmapSize.height
      ? this._vmtLayer : (this._vmtLayer = Object.assign(document.createElement('canvas'), { width: bitmapSize.width, height: bitmapSize.height }));
    const ctx = cv.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); ctx.scale(hr, vr);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const runs = [];   // contiguous stretches: { X, Yc, Hh (half-height px), stops: [x, color] }
    let run = null, prevI = null;
    const endRun = () => { if (run && run.X.length > 1) runs.push(run); run = null; };
    for (let i = from; i <= to; i++) {
      const b = bars[i];
      if (b?.open == null) { endRun(); continue; }
      const x = ts.logicalToCoordinate(i);
      const yH = series.priceToCoordinate(b.high), yL = series.priceToCoordinate(b.low);
      const { fill, edge } = _shapeColors(b);
      let color = fill ?? edge;
      if (x == null || yH == null || yL == null || !color) { endRun(); continue; }
      // faded: the color drawn opaque and the whole layer faded instead, so the
      // spine can't show through a see-through fill as a brighter streak
      if (faded) color = color.replace(/rgba\((\d+),\s*(\d+),\s*(\d+),[^)]+\)/, 'rgb($1,$2,$3)');
      const W = Math.max(2, spacing * (1 - VMT_GAP)), xl = x - W / 2, R = b.high - b.low;
      const Y = p => series.priceToCoordinate(p);
      const X = [], Yc = [], Hh = [];
      if (!(R > 0) || yL - yH < 2) {   // a flat day: a level run at the close
        const y = Y(b.close);
        if (y == null) { endRun(); continue; }
        for (let k = 0; k <= 4; k++) { X.push(xl + W * k / 4); Yc.push(y); Hh.push(0); }
      } else {
        const nb = Math.max(3, Math.min(VPC_BINS, Math.round((yL - yH) / VPC_BINS_PX)));
        const M = _vpcModel(b, nb);
        const f = p => Math.min(1, Math.max(0, Math.min(p - b.low, b.high - p) / (R * VPC_TIP))) ** 0.75
          * Math.exp(M.lam * (p - M.cb) / R) * M.pw / (M.Z * (R / nb));
        let fMax = 0;
        for (let k = 0; k <= 64; k++) fMax = Math.max(fMax, f(b.low + R * k / 64));
        // The path on the volume clock: [price, volume so far].
        const pts = [[b.open, 0], [b.open, VPC_AUCT_OPEN]];
        let c = VPC_AUCT_OPEN;
        const total = M.legs.reduce((a, [p, q]) => a + Math.abs(q - p), 0);
        for (const [p, q] of M.legs) {
          const nn = Math.max(4, Math.round(160 * Math.abs(q - p) / total));
          for (let j = 1; j <= nn; j++) {
            const a = p + (q - p) * (j - 1) / nn, z = p + (q - p) * j / nn;
            c += f((a + z) / 2) * Math.abs(z - a);
            pts.push([z, c]);
          }
        }
        const cEnd = c + VPC_AUCT_CLOSE;
        pts.push([b.close, cEnd]);
        const priceAt = cc => {
          let lo = 0, hi = pts.length - 1;
          while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m][1] < cc) lo = m; else hi = m; }
          const [p0, c0] = pts[lo], [p1, c1] = pts[hi];
          return c1 > c0 ? p0 + (p1 - p0) * (cc - c0) / (c1 - c0) : p1;
        };
        // Samples: the path's y, and the ribbon's half-height in px — the
        // chop at that price, VMT_BAND of the range × the profile's weight
        // there (the open and close carry their prices' weight, no pinch).
        const pxPerPrice = (yL - yH) / R;
        const N = Math.max(8, Math.round(W / VMT_STEP));
        for (let k = 0; k <= N; k++) {
          const pp = priceAt(cEnd * k / N), y = Y(pp);
          if (y == null) continue;
          X.push(xl + W * k / N); Yc.push(y);
          Hh.push(0.5 * VMT_BAND * R * Math.pow(f(pp) / (fMax || 1), VMT_BAND_EASE) * pxPerPrice);
        }
      }
      if (X.length < 2) { endRun(); continue; }
      if (run && prevI === i - 1) {
        // The bridge across the gap to this day's open: eased (cosine) in
        // both height and thickness, so the stream flows on.
        const ax = run.X[run.X.length - 1], ay = run.Yc[run.Yc.length - 1], ah = run.Hh[run.Hh.length - 1];
        const zx = X[0], zy = Yc[0], zh = Hh[0];
        const nb2 = Math.max(2, Math.round((zx - ax) / VMT_STEP));
        for (let k = 1; k < nb2; k++) {
          const t = k / nb2, e2 = (1 - Math.cos(Math.PI * t)) / 2;
          run.X.push(ax + (zx - ax) * t); run.Yc.push(ay + (zy - ay) * e2); run.Hh.push(ah + (zh - ah) * e2);
        }
        run.stops.push([(ax + zx) / 2, color, run.stops[run.stops.length - 1][1]]);
      } else {
        endRun();
        run = { X: [], Yc: [], Hh: [], stops: [[X[0], color, color]] };
      }
      for (let k = 0; k < X.length; k++) { run.X.push(X[k]); run.Yc.push(Yc[k]); run.Hh.push(Hh[k]); }
      prevI = i;
    }
    endRun();
    // For the eye only: the whole stream eased (Gaussian in px) — the path a
    // touch, the thickness more — so it swells and narrows fluidly.
    const blur = (A, X, sdPx) => {
      const step = (X[X.length - 1] - X[0]) / (X.length - 1) || 1;
      const sd = sdPx / step, r = Math.ceil(sd * 2.5);
      if (r < 1) return A;
      const wts = []; for (let d = -r; d <= r; d++) wts.push(Math.exp(-0.5 * (d / sd) ** 2));
      const O = new Array(A.length);
      for (let k = 0; k < A.length; k++) {
        let sum = 0, ws = 0;
        for (let d = -r; d <= r; d++) { const m = k + d; if (m < 0 || m >= A.length) continue; sum += A[m] * wts[d + r]; ws += wts[d + r]; }
        O[k] = sum / ws;
      }
      return O;
    };
    const curve = (xs, ys, start) => {
      if (start) ctx.moveTo(xs[0], ys[0]); else ctx.lineTo(xs[0], ys[0]);
      for (let k = 1; k < xs.length - 1; k++) ctx.quadraticCurveTo(xs[k], ys[k], (xs[k] + xs[k + 1]) / 2, (ys[k] + ys[k + 1]) / 2);
      ctx.lineTo(xs[xs.length - 1], ys[ys.length - 1]);
    };
    for (const r of runs) {
      const Yc = blur(r.Yc, r.X, VMT_PATH_SOFT), Hh = blur(r.Hh, r.X, VMT_BAND_SOFT);
      const up = Yc.map((y, k) => y - Hh[k]), dn = Yc.map((y, k) => y + Hh[k]);
      // Day-by-day color, blended over VMT_BLEND px at each boundary.
      const x0 = r.X[0], x1 = r.X[r.X.length - 1], span = (x1 - x0) || 1;
      const gr = ctx.createLinearGradient(x0, 0, x1, 0);
      const at = x => Math.max(0, Math.min(1, (x - x0) / span));
      gr.addColorStop(0, r.stops[0][1]);
      for (let k = 1; k < r.stops.length; k++) {
        const [bx, cNew, cOld] = r.stops[k];
        gr.addColorStop(at(bx - VMT_BLEND / 2), cOld);
        gr.addColorStop(at(bx + VMT_BLEND / 2), cNew);
      }
      gr.addColorStop(1, r.stops[r.stops.length - 1][1]);
      ctx.fillStyle = gr; ctx.strokeStyle = gr;
      ctx.beginPath();
      curve(r.X, up, true);
      curve(r.X.slice().reverse(), dn.slice().reverse(), false);
      ctx.closePath(); ctx.fill();
      // A thin spine of the same fill, so steep, thin stretches stay visible.
      ctx.lineWidth = VMT_SPINE;
      ctx.beginPath(); curve(r.X, Yc, true); ctx.stroke();
    }
    out.save(); out.globalAlpha = VMT_ALPHA * fade; out.drawImage(cv, 0, 0); out.restore();
  });
};


/** Draws the Shift+J slices under the candle series (zOrder 'bottom'), from
 * the ChartManager's current _candleSlice = { from, to, colorAt(i, price), wickAt?, edgeAt? }. */
class CandleSlicePrimitive {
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
    const cm = this._cm;
    const sl = cm._candleSliced || cm._knotSliced ? cm._candleSlice : null;   // (Shift+B's combo step slices its own candles)
    if (!sl || !this._chart || !this._series) return;
    const ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    const from = Math.max(sl.from, Math.floor(range.from) - 1);
    const to = Math.min(sl.to, Math.ceil(range.to) + 1, cm._curN);
    if (to < from) return;
    const series = this._series;
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      const w = _candleBodyWidth(ts.options().barSpacing, window.devicePixelRatio || 1);
      const ww = Math.min(w, Math.max(CANDLE_SLICE_WICK_MIN, Math.min(CANDLE_SLICE_WICK_MAX, Math.round(w * 0.15))));
      // Rows [y0, y1) at width wd, colored per row (runs merged).
      const column = (i, x, y0, y1, wd, colorAt = sl.colorAt) => {
        let runStart = y0, runColor = null;
        for (let y = y0; y <= y1; y++) {
          const c = y < y1 ? colorAt(i, series.coordinateToPrice(y + 0.5)) : null;
          if (c === runColor) continue;
          if (runColor) { ctx.fillStyle = runColor; ctx.fillRect(x - wd / 2, runStart, wd, y - runStart); }
          runStart = y; runColor = c;
        }
      };
      for (let i = from; i <= to; i++) {
        const b = cm._bars[i];
        const x = ts.logicalToCoordinate(i);
        const yH = series.priceToCoordinate(b.High ?? b.high), yL = series.priceToCoordinate(b.Low ?? b.low);
        const yO = series.priceToCoordinate(b.Open ?? b.open), yC = series.priceToCoordinate(b.Close ?? b.close);
        if (x == null || yH == null || yL == null || yO == null || yC == null) continue;
        const top = Math.floor(Math.min(yH, yL)), bottom = Math.ceil(Math.max(yH, yL));
        let bTop = Math.floor(Math.min(yO, yC)), bBot = Math.ceil(Math.max(yO, yC));
        if (bBot - bTop < 1) bBot = bTop + 1;               // doji: still a 1px body
        const wickAt = sl.wickAt ?? sl.colorAt;
        column(i, x, top, bTop, ww, wickAt);                // upper wick
        column(i, x, bTop, bBot, w);                        // body
        column(i, x, bBot, bottom, ww, wickAt);             // lower wick
        const edge = sl.edgeAt?.(i, b.Close ?? b.close);    // body outline ('sigma': the close's zone)
        if (edge && w >= 3) { ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.strokeRect(x - w / 2 + 0.5, bTop + 0.5, w - 1, bBot - bTop - 1); }
      }
    });
  }
}
// Volume histogram — its own pane directly below price (a built-in pane
// definition ahead of any oscillator panes, see load()), in the app's volume
// orange (shared with the Volume Profile). Shorter than an oscillator pane
// (VOLUME_PANE_STRETCH vs 1). Shown/hidden by Shift+V, the show/hide panel's
// Volume row, or its own × — all one global setting (replay.js).
const C_VOLUME            = `rgba(${RGB_VOLUME},0.5)`;
const VOLUME_PANE_ID      = '__volume__';
const VOLUME_PANE_STRETCH = 0.6;
// Oscillator panes (oscillators indicator) — height shares as stretch
// factors: each oscillator pane 1, the price pane max(3, 1.5 × pane count),
// so price keeps 75% with one pane and ~60% with several instead of
// shrinking as panes are added. The separators can still be dragged.
const PRICE_PANE_MIN_STRETCH = 3;
const PRICE_PANE_PER_OSC     = 1.5;
const OSC_PANE_STRETCH       = 1;

// Oscillator panes' main line color — the 'fg' token from osc_panes.py:
// off-white on dark, dark grey on light, so the colored divergence lines are
// the only colored strokes in a pane. Re-applied on theme switch.
const PANE_FG = { dark: 'rgba(225,225,218,0.85)', light: 'rgba(60,60,60,0.85)' };
const paneColor = c => c === 'fg' ? PANE_FG[isDark() ? 'dark' : 'light'] : c;

// Oscillator panes' axis labels. Every pane shares one price-axis width —
// the widest label anywhere — so OBV / Volume MA's raw digits
// ('4000000000.00') would widen the axis for all panes, price included.
// Large magnitudes are abbreviated (4.00B, 35.8M, 12.3K); small ones keep
// two decimals exactly as before (RSI 60.50, MACD 3.79).
function compactNumber(v) {
  const a = Math.abs(v);
  // K only from 10,000 up — '4567.00' is no wider than '4.57K' and more exact.
  for (const [div, suffix, min] of [[1e12, 'T', 1e12], [1e9, 'B', 1e9], [1e6, 'M', 1e6], [1e3, 'K', 1e4]]) {
    if (a >= min) {
      const x = v / div, ax = Math.abs(x);
      return x.toFixed(ax >= 100 ? 0 : ax >= 10 ? 1 : 2) + suffix;
    }
  }
  return v.toFixed(2);
}
const PANE_PRICE_FORMAT = { type: 'custom', formatter: compactNumber, minMove: 0.01 };

// Stretch factor every other pane shrinks to while one oscillator pane is
// maximized — effectively zero height, without removing (and rebuilding) them.
const COLLAPSED_PANE_STRETCH = 0.0001;

// Divergence lines inside an oscillator pane (oscillators' show_divergences):
// one segment per divergence, between the oscillator's values at the two
// swings that were compared — the in-pane twin of the price chart's pivot
// lines (same colors). A series primitive on the line the divergences were
// measured on, so prices map through that line's own scale. Segments appear
// once replay reaches their confirmation bar (vf), like the price markers.
class DivLinesPrimitive {
  constructor(lines) {
    this._lines = lines;   // [{t0, v0, t1, v1, vf, bull}]
    this._n = -1;
    const renderer = { draw: target => this._draw(target) };
    this._views = [{ renderer: () => renderer, zOrder: () => 'top' }];
  }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._request = requestUpdate; }
  detached() { this._chart = this._series = this._request = null; }
  paneViews() { return this._views; }
  setRevealed(n) { if (n !== this._n) { this._n = n; this._request?.(); } }
  _draw(target) {
    if (!this._chart || !this._series) return;
    const ts = this._chart.timeScale();
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      ctx.lineWidth = 1.5;
      for (const ln of this._lines) {
        if (ln.vf > this._n) continue;
        const x0 = ts.timeToCoordinate(ln.t0), x1 = ts.timeToCoordinate(ln.t1);
        const y0 = this._series.priceToCoordinate(ln.v0), y1 = this._series.priceToCoordinate(ln.v1);
        if (x0 == null || x1 == null || y0 == null || y1 == null) continue;
        ctx.strokeStyle = ln.bull ? DIV_BULL : DIV_BEAR;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
      ctx.restore();
    });
  }
}

// Divergence colours — aqua / strong red, distinct from candle teal/salmon
const DIV_BULL         = 'rgba(0,229,255,1)';
const DIV_BULL_HIDDEN  = 'rgba(0,229,255,0.55)';
const DIV_BEAR         = 'rgba(255,50,50,1)';
const DIV_BEAR_HIDDEN  = 'rgba(255,50,50,0.55)';

// Segment colours
// fvg/ob/gap/liq no longer appear here — all four are zone types (see
// ZONE_SERIES below), styled from their own event data (dir/mitigated/
// fillOpacity/zoneOpacity) inside their own ob_zone_series.js/
// fvg_zone_series.js/gap_zone_series.js/liquidity_zone_series.js instead of
// this flat color table.
const SEG_COLORS = {
  bos_bull:   'rgba(38,166,154,0.45)',
  bos_bear:   'rgba(239,83,80,0.45)',
  choch_bull: 'rgba(38,166,154,0.9)',
  choch_bear: 'rgba(239,83,80,0.9)',
};

// Segment line widths and styles (match original app)
const SEG_WIDTH  = { bos: 1 };
const SEG_LSTYLE = { bos: 0 };  // 0=solid, 2=dashed

export class ChartManager {
  constructor(container) {
    this._container = container;
    this._chart     = null;
    this._candles   = null;
    this._lines     = {};      // col -> static LineSeries
    this._paneDefs    = [];    // oscillator pane layouts from the server (osc_panes.py), in order
    this._paneHidden  = new Set(); // pane keys switched off in the show/hide panel
    this._paneSeries  = {};    // col -> series living in an oscillator pane
    this._paneData    = {};    // col -> per-bar data, built once per load, sliced in reveal()
    this._paneDivLines = {};   // pane id -> {target col: [divergence segments]}, built once per load
    this._paneDivPrims = [];   // attached DivLinesPrimitive instances (one per target line)
    this._engine    = null;    // DynamicVWAPEngine
    this._stLine    = null;    // Supertrend — single series, per-point color
    this._segSeries = {};      // type -> LineSeries[]
    this._segEvents = {};      // type -> event[]
    this._segKeys   = {};      // type -> number[] (dirty-check)
    this._pocSeries    = [];    // LineSeries[] — one per POC level
    this._pocData      = null;  // {starts, prices} from events
    this._divMarkers     = [];   // [{b, vf, kind, hidden, label}] from events
    this._divShowLabels  = true;
    this._divShowMarkers = true;
    this._divShowWicks   = true;
    this._divShowCandles = false;
    this._divLineSeries = [];   // LineSeries[] for pivot comparison lines
    this._divLineData   = [];   // [{s, e, p0, p1, vf}]
    this._divLineKeys   = [];   // dirty-check per line
    this._divCandleSeries = null; // overlay series — thick wicks at divergence bars
    this._bars      = [];
    this._N         = 0;
    this._curN      = -1;
    this._tintEnabled = true;  // candle_colors' color/Fill_Color tint — toggled via setIndicatorVisible
    this._candleMode  = 'standard';   // live candle coloring, see CANDLE_MODES
    this._faint = false;   // faded plain candles (toggleFaintAt) — off again on each page load
    try { localStorage.removeItem('chartFaintCandles'); } catch {}   // (it used to be remembered)
    // Candle styles start fresh on every page load: Standard (plain), each
    // style's click view at its default — nothing carried over from last time.
    try { for (const k of [CANDLE_STYLE_KEY, TRI_VIEW_KEY, RIBBON_VIEW_KEY, NORMAL_VIEW_KEY]) localStorage.removeItem(k); } catch {}
    this._triView = TRI_ORDER[0];
    this._ribbonView = 'stems';
    this._normalView = 0;
    this._waveView = 0;
    this._costView = 0;
    this._monoView = 0;
    this._candleStyle = 'standard';   // indicator menu: Candles ⚙ (for this visit only)
    this._styleCandles = null;
    this._candleEndIdx = null;        // ranged coloring's end bar (',' then Shift+K), null = to the current bar
    this._candleSliced = false;       // Shift+J: per-price slices instead of whole candles
    this._candleSlice  = null;        // { from, to, colorAt } for CandleSlicePrimitive
    this._volCum      = null;         // cumulative volume, built per load (range averages for 'relvol')
    this._measureEl          = null;  // live drag-measure overlay box
    this._measureLabelEl     = null;
    this._measureStartEl     = null;  // starting-price span within the label (neutral color)
    this._measureDeltaEl     = null;  // $ / % change span within the label (up/down color)
    this._measureCurrentLine = null;  // price-line axis marker at the live cursor price
    this._init();
  }

  _chartColors() {
    return {
      bg:     cssVar('--chart-bg')     || '#000',
      text:   cssVar('--chart-text')   || '#aaa',
      grid:   cssVar('--chart-grid')   || '#111',
      border: cssVar('--chart-border') || '#222',
    };
  }

  applyTheme() {
    if (!this._chart) return;
    const c = this._chartColors();
    this._chart.applyOptions({
      layout:          { background: { color: c.bg }, textColor: c.text },
      grid:            { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      rightPriceScale: { borderColor: c.border },
      timeScale:       { borderColor: c.border },
    });
    this._chart.applyOptions({ layout: { panes: { separatorColor: c.border } } });
    // Theme-dependent pane line colors ('fg').
    for (const pane of this._paneDefs || []) {
      for (const s of pane.series) {
        if (s.color === 'fg') this._paneSeries[s.col]?.applyOptions({ color: paneColor('fg') });
      }
    }
  }

  _init() {
    const c = this._chartColors();
    this._chart = LightweightCharts.createChart(this._container, {
      // attributionLogo off: the TradingView credit the library's license
      // asks for lives in the help panel's footer instead (see help.js).
      layout:          { background: { color: c.bg }, textColor: c.text, attributionLogo: false,
                         panes: { separatorColor: c.border } },
      grid:            { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      crosshair:       { mode: LightweightCharts.CrosshairMode.Normal },
      // v5.2 default: draw whichever series is under the mouse on top of the
      // rest. On a chart this dense that makes lines jump in front of the
      // candles as the cursor moves — keep v4's fixed drawing order.
      hoveredSeriesOnTop: false,
      rightPriceScale: { borderColor: c.border, scaleMargins: { top: 0.03, bottom: 0.03 } },
      timeScale:       { borderColor: c.border, timeVisible: true },
    });

    this._candles = this._chart.addSeries(LightweightCharts.CandlestickSeries, {
      upColor:        C_UP,   downColor:       C_DOWN,
      borderUpColor:  C_UP,   borderDownColor: C_DOWN,
      wickUpColor:    C_UP,   wickDownColor:   C_DOWN,
    });
    this._candleMarkers = LightweightCharts.createSeriesMarkers(this._candles, []);
    // Invisible whitespace series holding every revealed bar's time (set in
    // reveal, before the candles). Works around a lightweight-charts 5.2.1
    // data-layer bug: while the candles are the ONLY series with data (e.g.
    // standard candle mode with the volume pane off), each candle setData
    // rebuilds the time-point map from scratch but leaves the sorted point
    // list on the old, now-empty records; once a second series gets data
    // (the Shift+K reference aVWAP), the next candle setData's cleanup reads
    // those stale records and deletes EVERY time point — empty time scale,
    // chart blank until something else invalidates it. With this series
    // always holding rows the candles are never alone, so that path never runs.
    this._timeKeeper = this._chart.addSeries(LightweightCharts.LineSeries, {
      visible: false, lastValueVisible: false, priceLineVisible: false,
      crosshairMarkerVisible: false,
    });
    this._candleSlicePrim = new CandleSlicePrimitive(this);
    this._candles.attachPrimitive(this._candleSlicePrim);
    this._candleStylePrim = new CandleStylePrimitive(this);   // candle styles (indicator menu)
    this._candles.attachPrimitive(this._candleStylePrim);
    this._pocFanPrim = new PocFanPrimitive(this);   // Shift+N POC fan, draws _pocFan
    this._candles.attachPrimitive(this._pocFanPrim);

    this._fanDensPrim = new FanDensityPrimitive(this);   // Alt+H aVWAP density profiles, draws _fanDensList
    this._candles.attachPrimitive(this._fanDensPrim);
    this._avClusterPrim = new AvwapClusterPrimitive(this);   // Shift+A aVWAP clusters, draws _avClusterList
    this._candles.attachPrimitive(this._avClusterPrim);
    this._zoneMapPrim = new ZoneMapPrimitive(this);   // Shift+D aVWAP density zone maps, draws _zoneMapList
    this._candles.attachPrimitive(this._zoneMapPrim);
    this._knotPrim = new KnotPrimitive(this);   // Shift+B aVWAP knots, draws _knotList
    this._candles.attachPrimitive(this._knotPrim);


    // Overlay series — transparent body, thick wicks/borders at divergence pivot bars
    this._divCandleSeries = this._chart.addSeries(LightweightCharts.CandlestickSeries, {
      upColor:          'rgba(0,0,0,0)',
      downColor:        'rgba(0,0,0,0)',
      borderUpColor:    'rgba(0,0,0,0)',
      borderDownColor:  'rgba(0,0,0,0)',
      wickUpColor:      'rgba(0,0,0,0)',
      wickDownColor:    'rgba(0,0,0,0)',
      wickWidth:        2,
      priceLineVisible:       false,
      lastValueVisible:       false,
      crosshairMarkerVisible: false,
    });

    onThemeChange(() => this.applyTheme());

    window.addEventListener('resize', () => {
      if (this._chart) {
        this._chart.resize(this._container.clientWidth, this._container.clientHeight);
      }
    });
  }

  // ── Static + Supertrend series setup ────────────────────────────────────

  load(bars, styles = {}, panes = []) {
    this._bars = bars;
    this._volCum = null;
    this._qqe = null;   // 'qqemod' candle state, built on first use per load
    this._lambdaCache = null;   // 'lambda' candle mode, per anchor / side
    this._distCache = null;     // Shift+N modes' FanDist, per anchor
    this._lambdaFlip  = null;   // Alt+Shift+K side override { a, side }
    this._candleRefIdx = null;   // σ-mode anchor bar — bars changed, drop it
    this._candleEndIdx = null;   // ranged coloring's end bar (',' then Shift+K)
    this._N    = bars.length;
    this.clearMeasure();

    // Remove old static series
    for (const s of Object.values(this._lines)) this._chart.removeSeries(s);
    this._lines = {};


    // Remove old Supertrend series
    if (this._stLine) { try { this._chart.removeSeries(this._stLine); } catch (_) {} this._stLine = null; }

    // Remove old segment series
    this._destroySegments();

    // Create one LineSeries per styled column
    for (const [col, st] of Object.entries(styles)) {
      this._lines[col] = this._chart.addSeries(LightweightCharts.LineSeries, {
        color:                  st.color,
        lineWidth:              st.width,
        lineStyle:              st.lineStyle,
        priceLineVisible:       false,
        lastValueVisible:       false,
        crosshairMarkerVisible: false,
      });
    }

    // Supertrend: single series with per-point color (teal = uptrend, red = downtrend)
    if (bars.length > 0 && 'Supertrend_Direction' in bars[0]) {
      this._stLine = this._chart.addSeries(LightweightCharts.LineSeries, {
        lineWidth: 2,
        priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
      });
    }

    // Oscillator panes — per-bar data built once here (whitespace {time} where
    // a value is missing, so every column's array stays index-aligned with
    // the bars for reveal()'s slice), then the panes themselves.
    this._destroyPanes();
    // Volume first — its own built-in pane right under price.
    const volumePane = {
      id: VOLUME_PANE_ID, key: 'Volume', label: 'Volume', stretch: VOLUME_PANE_STRETCH,
      series: [{ col: VOLUME_PANE_ID, kind: 'histogram', color: C_VOLUME }],
      refs: [], div: [], margins: { top: 0.2, bottom: 0 },
    };
    this._paneDefs = [volumePane, ...(panes || [])];
    this._paneData = {
      [VOLUME_PANE_ID]: bars.map(b => ({ time: (b.Date || b.date || '').slice(0, 10), value: b.Volume ?? b.volume ?? 0 })),
    };
    for (const pane of this._paneDefs) {
      for (const s of pane.series) {
        if (s.col === VOLUME_PANE_ID) continue;
        this._paneData[s.col] = bars.map(b => {
          const time = (b.Date || b.date || '').slice(0, 10);
          const v = b[s.col];
          if (v == null || Number.isNaN(v)) return { time };
          if (s.kind === 'histogram') return { time, value: v, color: v >= 0 ? s.up : s.down };
          // color_vs: per-bar color by which side of a reference line this
          // one is on (MACD signal: red above the MACD line, teal below).
          if (s.color_vs) {
            const ref = b[s.color_vs.ref];
            if (ref != null && !Number.isNaN(ref)) return { time, value: v, color: v > ref ? s.color_vs.above : s.color_vs.below };
          }
          return { time, value: v };
        });
      }
    }
    // Divergence segments per pane, grouped by the line they sit on.
    this._paneDivLines = {};
    const dateOf = b => (b.Date || b.date || '').slice(0, 10);
    for (const pane of this._paneDefs) {
      const byTarget = {};
      for (const d of pane.div || []) {
        for (let i = 0; i < bars.length; i++) {
          const prev = bars[i][d.col];
          if (prev == null || Number.isNaN(prev)) continue;
          if (d.sig && !bars[i][d.sig]) continue;   // divergence source: gated by its signal column
          const v0 = bars[prev]?.[d.target], v1 = bars[i][d.target];
          if (v0 == null || v1 == null) continue;
          (byTarget[d.target] ??= []).push({ t0: dateOf(bars[prev]), v0, t1: dateOf(bars[i]), v1,
                                             vf: i + (pane.div_right ?? 5), bull: d.kind === 'bull' });
        }
      }
      this._paneDivLines[pane.id] = byTarget;
    }
    this._buildPanes();

    // (Re)create dynamic VWAP engine
    if (this._engine) this._engine.destroy();
    this._engine = new DynamicVWAPEngine(this._chart);

    this._curN = -1;
    this.reveal(this._N - 1);
  }

  // ── Dynamic events + segment setup ──────────────────────────────────────

  loadEvents(events) {
    if (!this._engine) return;
    this._engine.load(this._bars, events);

    // Destroy any previous segment series and rebuild from new events
    this._destroySegments();
    this._buildSegments(events);
    this._destroyPoc();
    this._buildPoc(events.poc);
    const div = events.divergences || {};
    this._divMarkers     = div.markers      || [];
    this._divShowLabels  = div.show_labels  ?? true;
    this._divShowMarkers = div.show_markers ?? true;
    this._divShowWicks   = div.show_wicks   ?? true;
    this._divShowCandles = div.show_candles ?? false;
    this._destroyDivLines();
    this._buildDivLines(div.lines || [], div.show_pivots ?? false);
    if (this._curN >= 0) {
      this._engine.reveal(this._curN);
      this._revealSegments(this._curN);
      this._revealPoc(this._curN);
      this._revealDivMarkers(this._curN);
      this._revealDivLines(this._curN);
    }
  }

  // ── Reveal ───────────────────────────────────────────────────────────────

  reveal(n) {
    n = Math.max(0, Math.min(this._N - 1, n));
    const slice = this._bars.slice(0, n + 1);
    if (!slice.length) return;
    // lightweight-charts v5 throws ('Value is null') when series data is cut
    // back while the mouse's crosshair sits in the price pane and oscillator
    // panes exist — e.g. double-click / Home / ← to an earlier bar with the
    // cursor over the chart. Clearing the crosshair first avoids it; it
    // reappears on the next mouse move. Only needed when moving backward, so
    // forward playback leaves the crosshair alone.
    if (n < this._curN) this._chart.clearCrosshairPosition();
    this._curN = n;

    // Candles with per-bar color overrides
    const bodyTint = this._candleBodyTint(n);   // null in 'standard'
    const sliced = (this._candleSliced || this._knotSliced) && this._candleSlice != null;   // Shift+J slices (set by _candleBodyTint), or Shift+B's combo step's
    // '.' / Shift+. anchors and Alt+. fans (any step of the cycle): their candle solid yellow,
    // or the base color it was clicked to.
    const sigAnchors = this._engine?.dotAnchors?.() ?? new Map();
    this._sigAnchorKey = [...sigAnchors].sort((a, b) => a[0] - b[0]).join(';');
    // Shift+H pinches: their live extremes — the highest-high candle magenta,
    // the lowest-low candle neon green — so the active range stands out.
    for (const d of this._densities ?? []) {
      if (d.zmap && d.step === 'pinch' && d.a <= n && this._engine) {   // Shift+D's pinch step: both ends, as Shift+H's
        const top = this._pinchTop(d, n), { hi, lo } = this._pinchExtremes(d.a, top, this._pinchSideAt(d.a, null, top));
        sigAnchors.set(hi, C_PINCH_CANDLE.hi);
        sigAnchors.set(lo, C_PINCH_CANDLE.lo);
        continue;
      }
      if ((d.cluster || d.zmap) && d.a <= n) { sigAnchors.set(d.a, null); continue; }   // Shift+A / Shift+D: its anchor yellow
      if (!d.pinch || d.a > n || !this._engine) continue;
      const { hi, lo } = this._pinchExtremes(d.a, this._pinchTop(d, n), d.side);
      sigAnchors.set(hi, C_PINCH_CANDLE.hi);
      sigAnchors.set(lo, C_PINCH_CANDLE.lo);
    }
    const candles = slice.map((b, i) => {
      const time  = (b.Date || b.date || '').slice(0, 10);
      const entry = {
        time,
        open:  b.Open  ?? b.open,
        high:  b.High  ?? b.high,
        low:   b.Low   ?? b.low,
        close: b.Close ?? b.close,
      };
      // candle_colors' entire output (Fill_Color or color) is gated behind
      // _tintEnabled — toggling that indicator off should fall back to plain
      // up/down candles exactly as if candle_colors weren't configured at all.
      // 'Fill_Color' in b (not just truthy) detects a Fill_Color-based mode
      // (RelVolume, aVWAPStDev) even on bars where it's null — outside any
      // selected anchor's range, e.g. before the aVWAP range starts.
      const fillTintActive = this._tintEnabled && ('Fill_Color' in b);
      const fillClr = fillTintActive ? b.Fill_Color : null;
      const clr     = this._tintEnabled ? b.color    : null;
      if (fillClr) {
        // Body-fill-only tint (RelVolume, aVWAPStDev) — border/wick stay on
        // normal up/down coloring so the tint's signal (volume, stdev zone)
        // never overrides whether the candle itself was bullish/bearish.
        const ud = entry.close >= entry.open;
        entry.color       = fillClr;
        entry.borderColor = ud ? C_UP : C_DOWN;
        entry.wickColor   = ud ? C_UP : C_DOWN;
      } else if (fillTintActive) {
        // Same mode, but this bar has no tint (outside the anchor's range) —
        // hollow candle: keep the normal up/down border/wick, empty the
        // fill, so untinted context reads as background instead of visually
        // competing with the tinted zone.
        const ud = entry.close >= entry.open;
        entry.color       = 'rgba(0,0,0,0)';
        entry.borderColor = ud ? C_UP : C_DOWN;
        entry.wickColor   = ud ? C_UP : C_DOWN;
      } else if (clr && clr !== '#000000') {
        const opaque = clr.replace(/rgba\((\d+),\s*(\d+),\s*(\d+),[^)]+\)/, 'rgba($1,$2,$3,1.0)');
        entry.color       = clr;
        entry.borderColor = opaque;
        entry.wickColor   = opaque;
      } else if (clr === '#000000') {
        const ud = entry.close >= entry.open;
        entry.color       = 'rgba(0,0,0,0)';
        entry.borderColor = ud ? C_UP : C_DOWN;
        entry.wickColor   = ud ? C_UP : C_DOWN;
      }
      // Live candle mode (Shift+K): whole candle in the mode's color,
      // filled when up, hollow when down.
      const sliceIn = sliced && i >= this._candleSlice.from && i <= this._candleSlice.to;
      let tint = sliceIn ? { fill: 'rgba(0,0,0,0)', edge: 'rgba(0,0,0,0)', wick: 'rgba(0,0,0,0)' }   // CandleSlicePrimitive draws it
        : bodyTint ? bodyTint(i, entry) : null;
      // Faded candles (a click on a candle, toggleFaintAt): any bar left as a
      // plain candle — no coloring and no indicator tint — drawn see-through.
      if (!tint && this._faint && entry.color == null) {
        const c = entry.close >= entry.open ? C_FAINT.up : C_FAINT.down;
        tint = { fill: c.fill, edge: c.edge, wick: c.edge };
      }
      if (tint?.edge) {                  // body carries the mode, wick the direction
        entry.color       = tint.fill;
        entry.borderColor = tint.edge;
        entry.wickColor   = tint.wick ?? tint.edge;
      } else if (tint) {
        entry.color       = entry.close >= entry.open ? tint : 'rgba(0,0,0,0)';
        entry.borderColor = tint;
        entry.wickColor   = tint;
      }
      if (sigAnchors.has(i)) {
        entry.color = entry.borderColor = entry.wickColor = sigAnchors.get(i) ?? C_CANDLE_POC;
      }
      return entry;
    });
    this._timeKeeper.setData(candles.map(c => ({ time: c.time })));   // whitespace — see constructor
    // A candle style other than 'standard' (indicator menu): CandleStylePrimitive
    // draws the bars from their colors; the series stays, drawn clear.
    // Faded candles (a click) go the same way, so their wicks can stop at the
    // see-through body instead of running through it.
    if (this._candleStyle !== 'standard' || this._faint) {
      this._styleCandles = candles;
      this._candles.setData(candles.map(c => (c.open == null ? c : { ...c, color: C_CLEAR, borderColor: C_CLEAR, wickColor: C_CLEAR })));
      // The price line and its axis tag take the last bar's color — clear
      // here, so give them the bar's own (opaque) color instead.
      const last = [...candles].reverse().find(c => c.open != null);
      if (last) {
        const up = last.close >= last.open;
        const c = [last.borderColor, last.wickColor, last.color].find(v => v && v !== C_CLEAR) ?? (up ? C_UP : C_DOWN);
        this._candles.applyOptions({ priceLineColor: c.replace(/rgba\((\d+),\s*(\d+),\s*(\d+),[^)]+\)/, 'rgb($1,$2,$3)') });
      }
    } else {
      this._styleCandles = null;
      this._candles.applyOptions({ priceLineColor: '' });   // back to the bar's own color
      this._candles.setData(candles);
    }
    this._candleStylePrim?.update();
    this._candleSlicePrim?.update();
    this._pocFanPrim?.update();
    // Alt+H density profile: from its anchor to this bar, once the anchor is revealed.
    // Alt+H density profiles: each from its anchor to this bar, once its anchor is revealed.
    // A high / low pair draws two in its place: from the highest high (red)
    // and the lowest low (teal) between its candle and this bar.
    this._fanDensList = [];
    this._fanPinches = [];
    this._avClusterList = [];
    this._zoneMapList = [];
    this._knotList = [];
    for (const d of this._densities ?? []) {
      if (d.knot) {
        // Shift+B aVWAP knots (avwap_knots.js): from its anchor to this bar, or to its window's end.
        if (d.a <= n) this._knotList.push({ id: d.id, a: d.a, top: this._pinchTop(d, n), step: d.step, view: d.knotView ?? 14 });   // opens on the teal / red half circles
        continue;
      }
      if (d.zmap) {
        // Shift+D zone maps (avwap_zones.js): from its anchor to this bar, or to its window's end.
        if (d.a <= n) this._zoneMapList.push({ id: d.id, a: d.a, top: this._pinchTop(d, n), step: d.step === 'tape' && d.tapeView === 'persist' ? 'persist' : d.step,
          dirTape: d.tapeView === 'dir', sizeView: d.sizeView, levelW: d.levelW, conflView: d.conflView, ichi: (d.oscIchi | 0) % 4, pinchView: d.pinchView, goldView: d.goldView,
          side: d.step === 'pinch' ? this._pinchSideAt(d.a, null, this._pinchTop(d, n)) : undefined });   // pinch step: which end the anchor is, as of its top   // tape clicks: purple / orange → direction → persistence
        continue;
      }
      if (d.cluster) {
        // Shift+A aVWAP clusters (avwap_cluster.js): from its anchor to this
        // bar, or to its window's end.
        if (d.a <= n) this._avClusterList.push({ id: d.id, a: d.a, top: this._pinchTop(d, n),
          step: d.step === 'members' && d.allLines ? 'zones' : d.step, lowRes: !!d.lowRes, noProfile: !!d.noProfile, curveSide: d.curveSide, tenView: d.tenView });   // clicks: members ↔ every aVWAP; value area full ↔ low-res
        continue;
      }
      if (d.pinch) {
        // Shift+H pinch, from its own candle: the high / low pair's two fans
        // (highest high, lowest low since d.a) as direction butterflies on
        // their plain distributions, static at those candles, their density
        // POCs across the pinch's span ('bars'), plus the normal volume
        // profile over it (FanDensityPrimitive, _fanPinches) — the purple /
        // orange one after a second press, more presses stepping d.vp
        // (DENS_PINCH_VP_MODES, togglePinchAtX); 'lines' (a click): only
        // the two density POCs and the volume profile.
        if (d.a > n) continue;
        const pt = this._pinchTop(d, n);   // its window's end (',' then Shift+H), or the current bar
        const { hi, lo } = this._pinchExtremes(d.a, pt, d.side);
        d.anchors = { hi, lo };        // for checks
        const v = d.view === 'lines' || d.view === 'anchors' || d.view === 'avwaps' ? 'lines' : 'bars', from = Math.min(hi, lo);
        // Each density POC line starts at its own extreme candle (pinchFrom).
        // pinchRecent: the more recent extreme's half (its POC line, the shorter, is dashed).
        this._fanDensList.push({ id: `${d.id}:phi`, parent: d.id, a: hi, top: pt, equal: true, dir: true, view: v, rgb: DENS_PAIR_RGB.hi, noPocLine: d.view === 'avwaps', pinchFrom: hi, pinchRecent: hi > lo },
                               { id: `${d.id}:plo`, parent: d.id, a: lo, top: pt, equal: true, dir: true, view: v, rgb: DENS_PAIR_RGB.lo, noPocLine: d.view === 'avwaps', pinchFrom: lo, pinchRecent: lo > hi });
        this._fanPinches.push({ id: d.id, a: d.a, from, top: pt, vp: d.vp ?? 'vol', lines: d.view === 'lines' || d.view === 'avwaps', anchors: d.view === 'anchors', avwaps: d.view === 'avwaps', zoneStep: d.zoneStep ?? 0 });
        continue;
      }
      if (d.a > n) continue;
      if (!d.pair && !d.pairDir) { this._fanDensList.push({ ...d, top: n }); continue; }
      let hi = d.a, lo = d.a;
      for (let i = d.a + 1; i <= n; i++) {
        if (this._engine._highs[i] > this._engine._highs[hi]) hi = i;
        if (this._engine._lows[i] < this._engine._lows[lo]) lo = i;
      }
      if (d.pairDir) {
        // Pair direction: the high's and the low's fans, each as a direction
        // butterfly on its plain distribution; the half's own color only on
        // its centre line and peak line.
        this._fanDensList.push({ id: `${d.id}:dhi`, parent: d.id, a: hi, top: n, equal: true, dir: true, view: d.view, rgb: DENS_PAIR_RGB.hi },
                               { id: `${d.id}:dlo`, parent: d.id, a: lo, top: n, equal: true, dir: true, view: d.view, rgb: DENS_PAIR_RGB.lo });
        continue;
      }
      if (d.legs) {
        // Legs: earlier extreme → later extreme (ending there), later extreme → now.
        const e1 = Math.min(hi, lo), e2 = Math.max(hi, lo), col = i => (i === hi ? DENS_PAIR_RGB.hi : DENS_PAIR_RGB.lo);
        if (e2 > e1) this._fanDensList.push({ id: `${d.id}:l1`, parent: d.id, a: e1, top: e2, equal: false, view: d.view, rgb: col(e1), legs: true });
        this._fanDensList.push({ id: `${d.id}:l2`, parent: d.id, a: e2, top: n, equal: false, view: d.view, rgb: col(e2), legs: true });
        continue;
      }
      const comparable = !!d.comparable;
      this._fanDensList.push({ id: `${d.id}:hi`, parent: d.id, a: hi, top: n, equal: false, view: d.view, rgb: DENS_PAIR_RGB.hi, comparable },
                             { id: `${d.id}:lo`, parent: d.id, a: lo, top: n, equal: false, view: d.view, rgb: DENS_PAIR_RGB.lo, comparable });
    }
    this._fanDensPrim?.update();
    this._avClusterPrim?.update();
    this._zoneMapPrim?.update();
    this._knotPrim?.update();
    this._syncKnotHeat();
    for (const [col, series] of Object.entries(this._paneSeries)) {
      series.setData(this._paneData[col].slice(0, n + 1));
    }
    for (const { prim } of this._paneDivPrims) prim.setRevealed(n);

    // Static indicator lines. A column can opt into per-point color (e.g.
    // aVWAP_minmax's curve-to-straight coloring) by shipping a same-named
    // '{col}_curvecolor' companion column — generic hook, not specific to
    // any one indicator, same mechanism Supertrend below uses directly.
    for (const [col, series] of Object.entries(this._lines)) {
      const colorCol = col + '_curvecolor';
      const data = [];
      for (const b of slice) {
        const v = b[col];
        if (v != null && !Number.isNaN(v)) {
          const point = { time: (b.Date || b.date || '').slice(0, 10), value: v };
          const c = b[colorCol];
          if (c) point.color = c;
          data.push(point);
        }
      }
      series.setData(data);
    }

    // Supertrend — single line, per-point color switches at direction changes
    if (this._stLine) {
      const stData = [];
      for (const b of slice) {
        const time = (b.Date || b.date || '').slice(0, 10);
        const dir  = b.Supertrend_Direction;
        const up   = b.Supertrend_Lower;
        const dn   = b.Supertrend_Upper;
        if (dir == null) continue;
        const val = dir >= 0 ? up : dn;
        if (val == null || Number.isNaN(val)) continue;
        stData.push({ time, value: val, color: dir >= 0 ? C_UP : C_DOWN });
      }
      this._stLine.setData(stData);
    }

    // Dynamic VWAP engine
    if (this._engine) this._engine.reveal(n);

    // Segment indicators
    this._revealSegments(n);
    this._revealPoc(n);
    this._revealDivMarkers(n);
    this._revealDivLines(n);
    this._revealLambdaOverlay();
    this._revealDistOverlay();
  }

  // ── Segment helpers ──────────────────────────────────────────────────────

  _segColor(type, ev) {
    if (type === 'bos')  {
      const isBos = ev.sig === 'bos' || ev.sig === undefined;
      return ev.dir === 'bull'
        ? (isBos ? SEG_COLORS.bos_bull  : SEG_COLORS.choch_bull)
        : (isBos ? SEG_COLORS.bos_bear  : SEG_COLORS.choch_bear);
    }
    return 'rgba(150,150,150,0.6)';
  }

  _buildSegments(events) {
    this._segSeries = {};
    this._segEvents = {};
    this._segKeys   = {};

    for (const type of ['fvg', 'ob', 'bos', 'liq', 'gap', 'vp']) {
      const evts = events[type] || [];
      this._segEvents[type] = evts;
      this._segSeries[type] = [];
      this._segKeys[type]   = new Array(evts.length).fill(-2);

      const ZoneSeriesClass = ZONE_SERIES[type];
      for (const ev of evts) {
        if (type === 'vp') {
          this._segSeries[type].push(this._chart.addCustomSeries(new VolumeProfileSeries(), {
            priceLineVisible: false,
            lastValueVisible: false,
          }));
        } else if (ZoneSeriesClass) {
          this._segSeries[type].push(this._chart.addCustomSeries(new ZoneSeriesClass(), {
            priceLineVisible: false,
            lastValueVisible: false,
          }));
        } else {
          this._segSeries[type].push(this._chart.addSeries(LightweightCharts.LineSeries, {
            color:                  this._segColor(type, ev),
            lineWidth:              SEG_WIDTH[type]  || 1,
            lineStyle:              SEG_LSTYLE[type] || 0,
            priceLineVisible:       false,
            lastValueVisible:       false,
            crosshairMarkerVisible: false,
          }));
        }
      }
    }
  }

  _revealSegments(n) {
    for (const type of ['fvg', 'ob', 'bos', 'liq', 'gap', 'vp']) {
      const evts   = this._segEvents[type];
      const series = this._segSeries[type];
      const keys   = this._segKeys[type];
      if (!evts) continue;

      for (let i = 0; i < evts.length; i++) {
        const ev  = evts[i];
        const vf  = ev.vf ?? ev.s;    // visible_from (default = start bar)

        let key;
        if (n < vf) {
          key = -2;                    // not yet visible
        } else if (ev.da !== undefined && n >= ev.da) {
          key = -1;                    // displaced / off the cap
        } else {
          const endBar = Math.min(ev.e, n);
          key = endBar > ev.s ? endBar : -2;  // need at least 2 distinct timestamps
        }

        if (key === keys[i]) continue;
        keys[i] = key;

        if (key < 0) {
          series[i].setData([]);
        } else {
          const startTime = (this._bars[ev.s].Date || this._bars[ev.s].date || '').slice(0, 10);
          const endTime   = (this._bars[key].Date  || this._bars[key].date  || '').slice(0, 10);
          if (type === 'vp') {
            const payload = {
              lo: ev.lo, bs: ev.bs, bins: ev.bins, dir: ev.dir, fillOpacity: ev.fo ?? 0.4,
              poc: ev.poc, vah: ev.vah, val: ev.val, hvn: ev.hvn, lvn: ev.lvn,
              showHistogram: ev.sh ?? true, directionalColor: ev.dc ?? false,
              barStyle: ev.bst ?? 'bars',
              heatmapEmphasis: ev.hem ?? 'hvn',
              heatmapOpacity: ev.hop ?? 0.85, heatmapContrast: ev.hct ?? 2.0,
              heatmapLocality: ev.hloc ?? 0.0, nodeWindow: ev.nw ?? 2,
              histogramGrayscale: ev.hgs ?? false,
            };
            series[i].setData([
              { time: startTime, ...payload },
              { time: endTime,   ...payload },
            ]);
          } else if (ZONE_SERIES[type]) {
            const fillOpacity = ev.fo ?? 0.32;
            // level/zoneOpacity only matter to LiquidityZoneSeries (its own
            // precise-line-over-a-band rendering) — harmless extra fields on
            // the other zone types' data points, which just ignore them.
            const zoneOpacity = ev.zo ?? 0.15;
            const level = ev.p;
            series[i].setData([
              { time: startTime, high: ev.hi, low: ev.lo, dir: ev.dir, mitigated: !!ev.m, fillOpacity, zoneOpacity, level },
              { time: endTime,   high: ev.hi, low: ev.lo, dir: ev.dir, mitigated: !!ev.m, fillOpacity, zoneOpacity, level },
            ]);
          } else {
            series[i].setData([
              { time: startTime, value: ev.p },
              { time: endTime,   value: ev.p },
            ]);
          }
        }
      }
    }
  }

  // ── POC dynamic flat segments ────────────────────────────────────────────

  _buildPoc(poc) {
    if (!poc || !poc.starts) return;
    this._pocData = poc;
    this._pocSeries = poc.starts.map(() => this._chart.addSeries(LightweightCharts.LineSeries, {
      color:                  'rgba(255,165,0,0.35)',
      lineWidth:              4,
      lineStyle:              0,
      priceLineVisible:       false,
      lastValueVisible:       false,
      crosshairMarkerVisible: false,
    }));
  }

  _revealPoc(n) {
    if (!this._pocData || !this._pocSeries.length) return;
    const { starts, prices } = this._pocData;
    for (let i = 0; i < this._pocSeries.length; i++) {
      const start = starts[i];
      if (n < start) { this._pocSeries[i].setData([]); continue; }
      const price = prices[i][n];
      if (price == null) { this._pocSeries[i].setData([]); continue; }
      const startTime = (this._bars[start].Date || this._bars[start].date || '').slice(0, 10);
      const endTime   = (this._bars[n].Date   || this._bars[n].date   || '').slice(0, 10);
      this._pocSeries[i].setData(
        startTime === endTime
          ? [{ time: startTime, value: price }]
          : [{ time: startTime, value: price }, { time: endTime, value: price }]
      );
    }
  }

  _destroyPoc() {
    for (const s of this._pocSeries) {
      try { this._chart.removeSeries(s); } catch (_) {}
    }
    this._pocSeries = [];
    this._pocData   = null;
  }

  _buildDivLines(lines, showPivots) {
    this._divLineData   = [];
    this._divLineSeries = [];
    this._divLineKeys   = [];
    if (!showPivots) return;
    for (const ln of lines) {
      const bull  = ln.kind === 'bull';
      const color = bull ? DIV_BULL : DIV_BEAR;
      this._divLineData.push({ s: ln.s, e: ln.e, p0: ln.p0, p1: ln.p1, vf: ln.vf });
      this._divLineKeys.push(-2);
      this._divLineSeries.push(this._chart.addSeries(LightweightCharts.LineSeries, {
        color,
        lineWidth:              Math.min(ln.count, 3),
        lineStyle:              0,
        priceLineVisible:       false,
        lastValueVisible:       false,
        crosshairMarkerVisible: false,
      }));
    }
  }

  _revealDivLines(n) {
    for (let i = 0; i < this._divLineData.length; i++) {
      const d   = this._divLineData[i];
      const key = d.vf <= n ? 1 : -1;
      if (key === this._divLineKeys[i]) continue;
      this._divLineKeys[i] = key;
      if (key < 0) {
        this._divLineSeries[i].setData([]);
      } else {
        const t0 = (this._bars[d.s].Date || this._bars[d.s].date || '').slice(0, 10);
        const t1 = (this._bars[d.e].Date || this._bars[d.e].date || '').slice(0, 10);
        this._divLineSeries[i].setData([
          { time: t0, value: d.p0 },
          { time: t1, value: d.p1 },
        ]);
      }
    }
  }

  _destroyDivLines() {
    for (const s of this._divLineSeries) {
      try { this._chart.removeSeries(s); } catch (_) {}
    }
    this._divLineSeries = [];
    this._divLineData   = [];
    this._divLineKeys   = [];
  }

  _revealDivMarkers(n) {
    const markers     = [];
    const overlayData = [];
    for (const m of this._divMarkers) {
      if ((m.vf ?? m.b) > n) continue;
      const bar   = this._bars[m.b];
      const time  = (bar.Date || bar.date || '').slice(0, 10);
      const bull  = m.kind === 'bull';
      const color = bull ? DIV_BULL : DIV_BEAR;
      if (this._divShowMarkers) {
        markers.push({
          time,
          position: bull ? 'belowBar' : 'aboveBar',
          color,
          shape:    this._divShowLabels ? (bull ? 'arrowUp' : 'arrowDown') : (m.hidden ? 'circle' : 'square'),
          text:     this._divShowLabels ? m.label : '',
          size:     1,
        });
      }
      if (this._divShowWicks || this._divShowCandles) {
        const entry = {
          time,
          open:  bar.Open  ?? bar.open,
          high:  bar.High  ?? bar.high,
          low:   bar.Low   ?? bar.low,
          close: bar.Close ?? bar.close,
        };
        if (this._divShowWicks)   { entry.borderColor = color; entry.wickColor = color; }
        if (this._divShowCandles) { entry.color = color; }
        overlayData.push(entry);
      }
    }
    overlayData.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    // v5 moved markers out of the series API into a plugin, created once
    // per candle series (see _init) and fed the full marker list here.
    markers.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    this._candleMarkers.setMarkers(markers);
    this._divCandleSeries.setData(overlayData);
  }

  _destroySegments() {
    for (const seriesList of Object.values(this._segSeries)) {
      for (const s of seriesList) {
        try { this._chart.removeSeries(s); } catch (_) {}
      }
    }
    this._segSeries = {};
    this._segEvents = {};
    this._segKeys   = {};
  }

  // ── Utilities ────────────────────────────────────────────────────────────

  fitContent() {
    if (this._chart) this._chart.timeScale().fitContent();
  }

  /**
   * fitContent(), but self-verifying instead of trusting the library blindly.
   *
   * lightweight-charts has a long-standing upstream bug (e.g. tradingview/
   * lightweight-charts#966, #814, #251): fitContent() called soon after fresh
   * setData() on a (re)created chart can fit to a range far short of the real
   * bar count, and how long it takes to self-correct isn't fixed — it varies
   * with how much work is happening on the main thread (which is exactly why
   * a flat setTimeout delay lined up for one indicator styling but not a
   * heavier one). So instead of guessing a delay, check the result against
   * our own known bar count (this._N) and keep retrying — a real redraw
   * (reveal) plus fitContent — on a backoff schedule until it actually
   * matches, or we give up after ~2s (at which point content is at least
   * approximately right, just not pixel-perfect).
   */
  fitContentReliably() {
    if (!this._chart || this._N === 0 || !this._bars.length) return;
    const ts = this._chart.timeScale();
    // Compare against the real first/last dates, not just the logical index
    // span — lightweight-charts can report a logical range that already
    // covers every bar while still mapping the low end of it to the wrong
    // calendar date (a corrupted index, not just a truncated one), which a
    // span-only check would miss entirely.
    const wantFrom = (this._bars[0].Date || this._bars[0].date || '').slice(0, 10);
    const wantTo   = (this._bars[this._bars.length - 1].Date || this._bars[this._bars.length - 1].date || '').slice(0, 10);
    const delays = [0, 60, 150, 300, 600, 1000];
    let i = 0;
    const attempt = () => {
      // A fast ticker/config switch can destroy() this chart (chart.js's own
      // this._chart -> null) while an earlier attempt's setTimeout is still
      // pending — bail out instead of calling into a removed chart.
      if (!this._chart) return;
      this.reveal(this._curN);
      ts.fitContent();
      const range = ts.getVisibleRange();
      i++;
      if ((!range || range.from !== wantFrom || range.to !== wantTo) && i < delays.length) {
        setTimeout(attempt, delays[i]);
      }
    };
    attempt();
  }

  logicalAtX(x) {
    if (!this._chart) return null;
    return this._chart.timeScale().coordinateToLogical(x);
  }

  /** Bar index under pixel x, clamped to the currently-revealed range, or null if out of range/no chart. */
  barIndexAtX(x) {
    if (!this._chart || this._curN < 0) return null;
    const logical = this._chart.timeScale().coordinateToLogical(x);
    if (logical == null) return null;
    const barIdx = Math.round(logical);
    if (barIdx < 0 || barIdx > this._curN) return null;
    return barIdx;
  }

  /** Place/remove a manually-anchored VWAP at the candle under x. withStdev also draws +/- k*stdev bands around it; withProfile also pairs a Volume Profile with it (same anchor, removed together). Returns true (added) / false (removed) / null (out of range). */
  /** withProfile: true / 'vp' — Volume Profile alone ('<'); 'heat' — as a heatmap (Ctrl+,); 'lines' — its profile-coded aVWAP set alone (Shift+M). */
  toggleManualAnchorAtX(x, withStdev = false, withProfile = false) {
    if (!this._engine) return null;
    const barIdx = this.barIndexAtX(x);
    if (barIdx == null) return null;
    const r = this._engine.toggleManualAnchor(barIdx, this._curN, withStdev, withProfile);
    this._refreshCandleTint();
    return r;
  }

  /** Alt+, over a candle: the next profile kind's high / low pair there (see avwap_replay.js cyclePairAt). */
  cyclePairAtX(x) {
    if (!this._engine) return null;
    const barIdx = this.barIndexAtX(x);
    if (barIdx == null) return null;
    const r = this._engine.cyclePairAt(barIdx, this._curN);
    this._refreshCandleTint();
    return r;
  }

  /** Click at chart-local (x, y) on a σ-space volume profile ('.' / Shift+.)
   * or a '<' profile in normal mode: toggle the picked one's value-area view
   * (see avwap_replay.js PROFILE_CLICK_LINE_PX). True if one was hit. */
  toggleProfileAt(x, y, shift = false) {
    return !!this._engine?.toggleProfileAt(x, y, shift);
  }

  /** Click at chart-local (x, y) on a Shift+N step's lines (see poc_fan.js):
   * the anchor step adds or drops more value areas, the history step carries
   * the old POCs on to now, the key-candle step
   * the fans behind its averages. True if it was hit. */
  togglePocPickFansAt(x, y) {
    const m = this._candleMode;
    if (!['dpicks', 'danchor', 'dhist'].includes(m) || !this._pocFanPrim?.hitTest(x, y)) return false;
    if (m === 'dpicks') this._pocPickFans = !this._pocPickFans;
    else (this._pocMore ??= {})[m] = !this._pocMore[m];   // per step
    if (this._curN >= 0) this.reveal(this._curN);
    return true;
  }

  /** Alt+H over a candle: an aVWAP density profile from it (avwap_density.js),
   * alongside any others. Over a profile's own candle (within
   * DENS_REANCHOR_BARS) that one steps equal weight (the plain distribution)
   * → volume-weighted → the plain distribution split by its aVWAPs'
   * direction → the same for the high's and the low's fans → high / low pair
   * (two profiles, see avwap_density.js) → the same pair on one comparable
   * scale → the move's two legs on a true volume scale → off. */
  toggleDensityAtX(x) {
    const i = this.barIndexAtX(x);
    if (i == null) return;
    const list = this._densities ??= [];
    const d = [...list].reverse().find(p => !p.pinch && !p.cluster && !p.zmap && Math.abs(p.a - i) <= DENS_REANCHOR_BARS);   // Shift+H pinches answer only Shift+H
    if (!d) {
      // A new profile is an undo step (Shift+X / Ctrl+Z remove it).
      const id = this._densSeq = (this._densSeq ?? 0) + 1;
      list.push({ id, a: i, equal: true, view: 'bars' });   // starts on the plain (equal-weight) distribution
      this._engine?.pushUndoStep({ density: { id } });
    } else if (d.legs) this._densities = list.filter(p => p !== d);         // last step → removed
    else if (d.comparable) d.legs = true;
    else if (d.pair) d.comparable = true;
    else if (d.pairDir) { d.pairDir = false; d.equal = false; d.pair = true; }
    else if (d.dir) { d.dir = false; d.pairDir = true; }
    else if (d.equal) d.equal = false;
    else { d.dir = true; d.equal = true; }   // direction splits the plain (equal-weight) distribution
    if (this._curN >= 0) this.reveal(this._curN);
  }

  /** Shift+H over a candle: a pinch anchored on it (see reveal,
   * avwap_density.js) — the candle is one of the pair, fixed: its high when
   * the mouse is on its upper half (or above), its low on the lower half (or
   * below) (_pinchSideAt); the other is found: the lowest low (highest high)
   * since it, moving with new extremes. With one already shown, that one is
   * redrawn from it when the pair differs (the same pair steps it instead);
   * again over its candle (within DENS_REANCHOR_BARS) steps its volume
   * profile through DENS_PINCH_VP_MODES, and past the last removes it; over
   * another candle adds another. Clicks: everything ↔ the three levels. */
  togglePinchAtX(x, y = null) {
    const i = this.barIndexAtX(x);
    if (i == null) return;
    const list = this._densities ??= [];
    const side = this._pinchSideAt(i, y);
    // The pinch it would make is one already shown when it lands on the same
    // pair (as of the current bar) — then that one steps, wherever the press
    // was; else one near its own candle (DENS_REANCHOR_BARS) does.
    const n = this._curN, ex = n >= 0 && i <= n && this._engine ? this._pinchExtremes(i, n, side) : null;
    const same = p => { if (!ex || p.a > n || p.end != null) return false; const q = this._pinchExtremes(p.a, n, p.side); return q.hi === ex.hi && q.lo === ex.lo; };
    const d = [...list].reverse().find(p => p.pinch && same(p))
      ?? [...list].reverse().find(p => p.pinch && (p.side ?? 'hi') === side && Math.abs(p.a - i) <= DENS_REANCHOR_BARS)   // the other half switches side instead
      ?? [...list].reverse().find(p => p.pinch && p.end != null && Math.abs(p.end - i) <= DENS_REANCHOR_BARS);   // a windowed one: also over its end
    // Each further press steps its volume profile (DENS_PINCH_VP_MODES);
    // past the last one removes the pinch.
    const next = d && DENS_PINCH_VP_MODES[DENS_PINCH_VP_MODES.indexOf(d.vp ?? 'vol') + 1];
    const live = !d && [...list].reverse().find(p => p.pinch);
    if (next) d.vp = next;
    else if (d) this._densities = list.filter(p => p !== d);
    else if (live) {
      // New extremes: the pinch already shown is redrawn from this candle
      // instead of a second one being added — its volume profile back to
      // the first mode, its layout (clicks) kept. Undo puts it back.
      this._engine?.pushUndoStep({ density: { id: live.id, prev: { ...live } } });
      live.a = i;
      live.side = side;
      delete live.end;   // a plain press: no window
      delete live.vp;
    } else {
      const id = this._densSeq = (this._densSeq ?? 0) + 1;
      list.push({ id, a: i, side, pinch: true, view: 'avwaps' });   // opens on the aVWAPs view (the main one)
      this._engine?.pushUndoStep({ density: { id } });
    }
    if (this._curN >= 0) this.reveal(this._curN);
  }

  /** ',' then Shift+H: a pinch over the window [range start, candle under
   * x] — anchored on its first candle (its side by its structure within the
   * window, _pinchSideAt), the other end found inside the window, and
   * everything (groups, density POCs, volume profile, marks) stopping at the
   * window's end. Redraws the pinch shown, if any (undo puts it back), else
   * adds one. Start and end within DENS_REANCHOR_BARS → a plain Shift+H. */
  setPinchRangeAtX(startIdx, x, y = null) {
    const j = this.barIndexAtX(x);
    if (j == null) return;
    if (Math.abs(j - startIdx) <= DENS_REANCHOR_BARS) { this.togglePinchAtX(x, y); return; }
    const a = Math.min(startIdx, j), end = Math.max(startIdx, j);
    const side = this._pinchSideAt(a, null, end);
    const list = this._densities ??= [];
    const live = [...list].reverse().find(p => p.pinch);
    if (live) {
      this._engine?.pushUndoStep({ density: { id: live.id, prev: { ...live } } });
      Object.assign(live, { a, side, end });
      delete live.vp;
    } else {
      const id = this._densSeq = (this._densSeq ?? 0) + 1;
      list.push({ id, a, side, end, pinch: true, view: 'avwaps' });
      this._engine?.pushUndoStep({ density: { id } });
    }
    if (this._curN >= 0) this.reveal(this._curN);
  }

  /** Shift+A over a candle: aVWAP clusters from it (avwap_cluster.js) —
   * one at a time. Again over its anchor (or a window's end, within
   * DENS_REANCHOR_BARS) steps it 'members' → 'va' → 'ldiv' → 'curve' → 'tension' → removed; elsewhere
   * the one shown is redrawn from there (undo puts it back). */
  toggleClusterAtX(x) { this._toggleAnchoredAtX('cluster', AVC_STEPS, x); }

  /** A Shift+click on any Shift+A step's profile / histogram: it hidden
   * (the aVWAPs only) ↔ shown, kept across steps. True if hit. */
  toggleClusterProfileAt(x, y) {
    const id = this._avClusterPrim?.hitTest(x, y);
    const d = id != null ? (this._densities ?? []).find(p => p.id === id && p.cluster) : null;
    if (!d) return false;
    d.noProfile = !d.noProfile;
    if (this._curN >= 0) this.reveal(this._curN);
    return true;
  }

  /** A click on a Shift+A view (its bands or histogram): members only ↔
   * every aVWAP with the members bright ('zones'); the value area full ↔
   * low-res (fewer, coarser lines — replay speed). True if hit. */
  toggleClusterLinesAt(x, y) {
    const id = this._avClusterPrim?.hitTest(x, y);
    const d = id != null ? (this._densities ?? []).find(p => p.id === id && p.cluster) : null;
    if (!d || (d.step !== 'members' && d.step !== 'va' && d.step !== 'ldiv' && d.step !== 'curve' && d.step !== 'tension')) return false;
    if (d.step === 'tension') d.tenView = { spring: 'bow', bow: 'env', env: undefined }[d.tenView ?? 'spring'];
    else if (d.step === 'curve') d.curveSide = { both: 'up', up: 'down', down: 'per', per: undefined }[d.curveSide ?? 'both'];   // its clicks: one side at a time
    else if (d.step !== 'members') d.lowRes = !d.lowRes; else d.allLines = !d.allLines;
    if (this._curN >= 0) this.reveal(this._curN);
    return true;
  }

  /** A click on a Shift+D view: the tape purple / orange → direction (teal /
   * red) → zone persistence → purple / orange; size vs count: its histogram
   * steps the family (ratio → difference → both shapes), its map / aVWAPs
   * the mode (map → gold only → today's aVWAPs → over time; avwap_zones.js
   * nextSizeView). True if hit. */
  /** Shift+D size step: its histogram's hover tooltip at (x, y) —
   * { text, ms (its delay, or null for the default) } — or null. */
  zoneMapTooltipAt(x, y) { return this._zoneMapPrim?.tooltipAt(x, y) ?? null; }

  /** Shift+click on a Shift+D size step (its histogram or its map /
   * aVWAPs): wider density levels — 0.25 → 0.5 ATR → back to the fine
   * ones (avwap_zones.js ZM_LEVEL_ATR). True if one was hit. */
  widenZoneLevelsAt(x, y) {
    const id = this._zoneMapPrim?.sizeHitAt(x, y);
    const d = id != null ? (this._densities ?? []).find(p => p.id === id && p.zmap && p.step === 'size') : null;
    if (!d) return false;
    d.levelW = ((d.levelW ?? 0) + 1) % (ZM_LEVEL_STEPS + 1);
    if (this._curN >= 0) this.reveal(this._curN);
    return true;
  }

  toggleZoneTapeAt(x, y) {
    const hit = this._zoneMapPrim?.hitPart(x, y), id = hit?.id;
    const d = id != null ? (this._densities ?? []).find(p => p.id === id && p.zmap) : null;
    if (!d || (d.step !== 'tape' && d.step !== 'size' && d.step !== 'confl' && d.step !== 'osc' && d.step !== 'pinch' && d.step !== 'gold')) return false;
    if (d.step === 'gold') {   // the flat background band's views (orange → faded → grey → faded grey → grey edges) → the detailed gold map → back
      d.goldView = ZM_GOLD_VIEW_IDS[(ZM_GOLD_VIEW_IDS.indexOf(d.goldView ?? null) + 1) % ZM_GOLD_VIEW_IDS.length];
      this._toast?.(`Gold zone: ${zmGoldViewLabel(d.goldView)}`);
      if (this._curN >= 0) this.reveal(this._curN); return true;
    }
    if (d.step === 'pinch') { d.pinchView = { null: 'amber', amber: 'band', band: 'orange', orange: null }[d.pinchView ?? null]; if (this._curN >= 0) this.reveal(this._curN); return true; }   // tinted clouds → amber bands → bands by angle → orange detail
    if (d.step === 'osc') { d.oscIchi = ((d.oscIchi | 0) + 1) % 4; if (this._curN >= 0) this.reveal(this._curN); return true; }   // off → Ichimoku cloud → cost-basis Ichimoku → both
    if (d.step === 'confl') d.conflView = { base: 'ldiv', ldiv: 'lvn', lvn: null }[d.conflView ?? 'base'];
    else if (d.step === 'tape') d.tapeView = { base: 'dir', dir: 'persist', persist: 'base' }[d.tapeView ?? 'base'];
    else d.sizeView = nextSizeView(d.sizeView ?? 'rmap', hit.part);   // histogram: the next family; the map / aVWAPs: the next mode
    if (this._curN >= 0) this.reveal(this._curN);
    return true;
  }

  /** Shift+D over a candle: aVWAP density zone maps from it (avwap_zones.js),
   * stepped 'gold' → 'size' → 'pinch' → 'tape' → 'confl' → removed — as Shift+A. */
  toggleZoneMapAtX(x) { this._toggleAnchoredAtX('zmap', ZM_STEPS, x); }

  /** Shift+A / Shift+D: one entry of kind flag at a time. Again over its
   * anchor (or a window's end, within DENS_REANCHOR_BARS) steps it through
   * steps, then removes it; elsewhere the one shown is redrawn from there
   * (undo puts it back); none shown → a new one. */
  _toggleAnchoredAtX(flag, steps, x) {
    const i = this.barIndexAtX(x);
    if (i == null) return;
    const list = this._densities ??= [];
    const live = [...list].reverse().find(p => p[flag]);
    const near = live && (Math.abs(live.a - i) <= DENS_REANCHOR_BARS || (live.end != null && Math.abs(live.end - i) <= DENS_REANCHOR_BARS));
    if (near) {
      const next = steps[steps.indexOf(live.step) + 1];
      if (next) live.step = next;
      else this._densities = list.filter(p => p !== live);
    } else if (live) {
      this._engine?.pushUndoStep({ density: { id: live.id, prev: { ...live } } });
      Object.assign(live, { a: i, step: steps[0] });
      delete live.end; delete live.allLines; delete live.tapeView; delete live.sizeView; delete live.levelW; delete live.conflView; delete live.oscIchi; delete live.knotView; delete live.pinchView; delete live.goldView;   // a fresh start: no window, no click view
    } else {
      const id = this._densSeq = (this._densSeq ?? 0) + 1;
      list.push({ id, a: i, [flag]: true, step: steps[0] });
      this._engine?.pushUndoStep({ density: { id } });
    }
    if (this._curN >= 0) this.reveal(this._curN);
  }

  /** ',' then Shift+A: aVWAP clusters over the window [range start, candle
   * under x] — one aVWAP from each of its candles, as of its end. Redraws the
   * one shown (undo puts it back), else adds one. A window of
   * DENS_REANCHOR_BARS or less → a plain Shift+A. */
  setClusterRangeAtX(startIdx, x) { this._setAnchoredRangeAtX('cluster', AVC_STEPS, startIdx, x); }

  /** ',' then Shift+D: the zone maps over the window — as Shift+A's. */
  setZoneMapRangeAtX(startIdx, x) { this._setAnchoredRangeAtX('zmap', ZM_STEPS, startIdx, x); }

  /** Shift+B over a candle: aVWAP knots from it (avwap_knots.js) — where
   * its fan crosses itself → the combo view → over Shift+D's gold → removed
   * (KNOT_STEPS);
   * elsewhere it's redrawn from there. */
  toggleKnotAtX(x) { this._toggleAnchoredAtX('knot', KNOT_STEPS, x); }

  /** Click at chart-local (x, y) on a Shift+B entry's crossings: its click
   * view (avwap_knots.js K.view) — half circles ∪∩ (teal/red, the default → contests → grey) → minimal → rings → chevrons ˄˅ (grey → teal/red) → slashes ╱╲ (grey → teal/red) → dots → new beginnings → links →
   * links' new beginnings → lines → (not the combo step) grey aVWAPs → dots. True if hit. */
  toggleKnotGreyAt(x, y) {
    const id = this._knotPrim?.hitTest(x, y);
    const d = id != null ? (this._densities ?? []).find(p => p.id === id && p.knot) : null;
    if (!d) return false;
    const seq = d.step === 'combo' ? [14, 16, 12, 6, 8, 10, 13, 11, 15, 0, 4, 1, 5, 2, 7] : [14, 16, 12, 6, 8, 10, 13, 11, 15, 0, 4, 1, 5, 2, 3, 7];   // half circles (teal / red, contests, grey), minimal, rings, chevrons (grey, colored), slashes (grey, colored), dots, new beginnings, links, links' new beginnings, lines, (grey), grey + minimal
    d.knotView = seq[(seq.indexOf(d.knotView ?? 14) + 1) % seq.length];
    if (this._curN >= 0) this.reveal(this._curN);
    return true;
  }

  /** Shift+B's combo step: each such entry owns a Ctrl+, heatmap
   * (engine.createOwnedHeat — rejection vs acceptance, developing view) from
   * its anchor (to its window's end, if ranged); made when an entry reaches
   * the step, dropped when it leaves it or is removed. */
  _syncKnotHeat() {
    const eng = this._engine;
    const want = new Map();
    for (const d of this._densities ?? []) if (d.knot && d.step === 'combo' && d.a <= this._curN) want.set(d.id, d);
    this._knotHeats ??= new Map();
    for (const [id, h] of this._knotHeats) {
      const d = want.get(id);
      if (h.engine !== eng || !d || d.a !== h.a || (d.end ?? null) !== h.end) {
        if (h.engine === eng) eng?.dropOwnedHeat(h.entry);
        this._knotHeats.delete(id);
      }
    }
    if (!eng) return;
    for (const [id, d] of want) {
      if (this._knotHeats.has(id)) continue;
      const entry = eng.createOwnedHeat(d.a, this._pinchTop(d, this._curN), d.end ?? null);
      if (entry) this._knotHeats.set(id, { engine: eng, entry, a: d.a, end: d.end ?? null });
    }
  }

  /** Shift+B's combo step's candles (see KNOT_COMBO_CANDLE): the
   * liquidity vs volume coloring from the newest combo entry's anchor, lighter,
   * with a deeper orange, drawn sliced as Shift+J does (each price inside a
   * candle by its own level of a CANDLE_SLICE_BINS profile; the body outlined
   * by the close's level); only while no Shift+K / Shift+N coloring is on. Or
   * null. */
  _knotComboTint(n) {
    const d = [...(this._densities ?? [])].reverse().find(p => p.knot && p.step === 'combo' && p.a <= n);
    if (!d || !this._engine) return null;
    const a = d.a, top = this._pinchTop(d, n), K = KNOT_COMBO_CANDLE;
    const levelOf = lp => p => {
      const b = Math.min(lp.D.length - 1, Math.floor((p - lp.priceMin) / lp.binSize));
      if (b < 0) return null;
      return { rgb: K.rgb[lp.cls[b]], s: lp.max > 0 ? Math.abs(lp.D[b]) / lp.max : 0, vol: lp.D[b] < 0 };
    };
    const fillOf = lv => !lv.rgb ? 'rgba(0,0,0,0)'
      : `rgba(${lv.rgb},${(lv.vol ? K.dimMax * (0.4 + 0.6 * lv.s) : K.alphaMin + (K.alphaMax - K.alphaMin) * lv.s).toFixed(3)})`;
    const edgeOf = lv => !lv.rgb ? K.noneEdge : `rgba(${lv.rgb},${lv.vol ? K.dimEdge : K.edge})`;
    const lp = this._engine.liqVolProfile(a, top, CANDLE_SLICE_BINS);
    if (!lp) return null;
    const at = levelOf(lp);
    this._knotSliced = true;
    this._candleSlice = { from: a, to: top,
      colorAt: (i, p) => { const lv = at(p); return lv == null ? null : fillOf(lv); },
      wickAt: (i, p) => { const lv = at(p); return lv == null ? null : edgeOf(lv); },
      edgeAt: (i, close) => { const lv = at(close); return lv == null ? null : edgeOf(lv); },
    };
    return (i, e) => {
      if (i < a || i > top) return null;
      const lv = at(e.close);
      if (lv == null) return null;
      const edge = edgeOf(lv);
      return { fill: fillOf(lv), edge, wick: edge };
    };
  }

  /** ',' then Shift+B: aVWAP knots over the marked window. */
  setKnotRangeAtX(startIdx, x) { this._setAnchoredRangeAtX('knot', KNOT_STEPS, startIdx, x); }

  _setAnchoredRangeAtX(flag, steps, startIdx, x) {
    const j = this.barIndexAtX(x);
    if (j == null) return;
    if (Math.abs(j - startIdx) <= DENS_REANCHOR_BARS) { this._toggleAnchoredAtX(flag, steps, x); return; }
    const a = Math.min(startIdx, j), end = Math.max(startIdx, j);
    const list = this._densities ??= [];
    const live = [...list].reverse().find(p => p[flag]);
    if (live) {
      this._engine?.pushUndoStep({ density: { id: live.id, prev: { ...live } } });
      Object.assign(live, { a, end, step: steps[0] });
      delete live.allLines; delete live.tapeView; delete live.sizeView; delete live.levelW; delete live.conflView; delete live.oscIchi; delete live.knotView; delete live.pinchView; delete live.goldView;
    } else {
      const id = this._densSeq = (this._densSeq ?? 0) + 1;
      list.push({ id, a, end, [flag]: true, step: steps[0] });
      this._engine?.pushUndoStep({ density: { id } });
    }
    if (this._curN >= 0) this.reveal(this._curN);
  }

  /** A pinch's last bar as of bar n: its window's end, if it has one, else n. */
  _pinchTop(d, n) { return d.end != null ? Math.min(d.end, n) : n; }

  /** A pinch anchored on candle a, as of bar n: { hi, lo } — see
   * avwap_density.js pinchPair (a fixed on its side, the other found). */
  _pinchExtremes(a, n, side) {
    return pinchPair(this._engine, a, n, side);
  }

  /** Which side of candle i a pinch anchors (Shift+H / Shift+N): 'hi' if
   * no later bar (to the current one) has gone above its high, 'lo' if none
   * has gone below its low; when both or neither, the mouse (chart-local y)
   * decides — its upper half or above 'hi', lower half or below 'lo'. */
  _pinchSideAt(i, y, last = null) {
    const E = this._engine, H = E?._highs, L = E?._lows;
    if (!H) return 'hi';
    // The candle's own structure first: a high no later bar (to the current
    // one) has gone above is the top; a low none has gone below, the bottom.
    // Only when both or neither hold does the mouse decide (its upper half or
    // above → its high, lower half or below → its low).
    const n = Math.max(i, last ?? this._curN);   // a window's end, or the current bar
    let above = false, below = false;
    for (let j = i + 1; j <= n; j++) { if (H[j] > H[i]) above = true; if (L[j] < L[i]) below = true; }
    if (above !== below) return above ? 'lo' : 'hi';
    const p = y != null ? this._candles?.coordinateToPrice(y) : null;
    if (p != null && Number.isFinite(p)) return p >= (H[i] + L[i]) / 2 ? 'hi' : 'lo';
    return 'hi';
  }

  /** The latest swing high and swing low confirmed by bar n — ZigZag: a
   * high counts as a swing once price has fallen DENS_SWING_ATR × ATR(14)
   * below it (a low once it has risen that far above it), the highest high
   * (lowest low) of the leg being the swing. Only substantial moves make
   * swings, each confirmed as soon as the reversal happens; nothing after n
   * is used. { hi, lo } bar indices, null where none yet. */
  _zigzagSwings(n) {
    const e = this._engine, H = e._highs, L = e._lows, atr = e._getAtr(14);
    let dir = 0, hiIdx = -1, loIdx = -1, lastHi = null, lastLo = null;
    for (let i = 0; i <= n; i++) {
      const T = DENS_SWING_ATR * atr[i];
      if (hiIdx < 0) { hiIdx = loIdx = i; continue; }
      if (Number.isNaN(T)) { if (H[i] > H[hiIdx]) hiIdx = i; if (L[i] < L[loIdx]) loIdx = i; continue; }
      if (dir >= 0 && H[i] > H[hiIdx]) hiIdx = i;
      if (dir <= 0 && L[i] < L[loIdx]) loIdx = i;
      if (dir >= 0 && H[hiIdx] - L[i] >= T && i > hiIdx) {        // the high is confirmed: now falling
        if (dir === 0 && loIdx < hiIdx) lastLo = loIdx;
        lastHi = hiIdx; dir = -1; loIdx = i;
      } else if (dir <= 0 && H[i] - L[loIdx] >= T && i > loIdx) { // the low is confirmed: now rising
        if (dir === 0 && hiIdx < loIdx) lastHi = hiIdx;
        lastLo = loIdx; dir = 1; hiIdx = i;
      }
    }
    return { hi: lastHi, lo: lastLo };
  }

  /** Click at chart-local (x, y) on a Alt+H profile: that one's bars →
   * heatmap → moving heatmap → bars. True if one was hit. */
  toggleDensityWeightAt(x, y) {
    const hit = this._fanDensPrim?.hitTest(x, y);
    const id = (this._fanDensList ?? []).find(D => D.id === hit)?.parent ?? hit;   // a pair's half → its profile
    const d = id != null ? (this._densities ?? []).find(p => p.id === id) : null;
    if (!d) return false;
    // The direction steps' butterflies start static at their anchors; a click floats them first.
    // The pinch: the levels with the distributions as strips at the right
    // edge and every aVWAP of both groups drawn (avwap_density.js
    // _drawPinchAvwaps; its main view, where it opens) → the levels with each group's
    // strip on its own extreme candle and the volume profile as bars →
    // everything → back (its volume profile, normal or purple / orange, is
    // chosen by the key — see togglePinchAtX). (The strips without the
    // aVWAPs, 'lines', is no longer in the cycle.)
    d.view = (d.pinch ? { bars: 'avwaps', lines: 'avwaps', avwaps: 'anchors', anchors: 'bars', dual: 'avwaps' }
      : d.dir || d.pairDir ? { bars: 'float', float: 'heat', heat: 'moving', moving: 'bars' }
      : { bars: 'heat', heat: 'moving', moving: 'bars', float: 'heat' })[d.view];
    if (this._curN >= 0) this.reveal(this._curN);
    return true;
  }

  /** Shift+click at chart-local (x, y) on a Shift+H pinch (its volume
   * profile / strips or a density POC line): widen each density POC into a
   * zone — ±DENS_ZONE_ATR[step] ATR around it (avwap_density.js) — with the
   * aVWAPs ending inside it drawn, a step a click, then back to the plain
   * POCs. True if one was hit. */
  widenPinchZoneAt(x, y) {
    const hit = this._fanDensPrim?.hitTest(x, y);
    const id = (this._fanDensList ?? []).find(D => D.id === hit)?.parent ?? hit;
    const d = id != null ? (this._densities ?? []).find(p => p.id === id && p.pinch) : null;
    if (!d) return false;
    d.zoneStep = ((d.zoneStep ?? 0) + 1) % (DENS_PINCH_ZONE_STEPS + 1);
    if (this._curN >= 0) this.reveal(this._curN);
    return true;
  }

  /** Click at chart-local (x, y) on a candle inside the HVN / LVN split
   * coloring's span ('vpsplit'): switch it to relative volume ('relvol',
   * out of the Shift+K cycle) and back. True if one was hit. */
  /** Click at chart-local (x, y) on the 'ribbon2' candle style, within a bar's
   * high–low: step its view (_ribbonView) stems → lines → plain → color, remembered,
   * with a note on the chart. True if one was hit. */
  /** Click at chart-local (x, y) on the Triangles candle style, within a bar's
   * high–low: its next click view (TRI_VIEW_KEY), remembered, with a note. */
  clickTriAt(x, y) {
    if (this._candleStyle !== 'tri' || TRI_ORDER.length < 2 || !this._engine || this._curN < 0) return false;   // (one view: a click fades the candles instead)
    const i = this.barIndexAtX(x);
    if (i == null || i > this._curN) return false;
    const yH = this._candles.priceToCoordinate(this._engine._highs[i]), yL = this._candles.priceToCoordinate(this._engine._lows[i]);
    if (yH == null || yL == null || y < yH - 6 || y > yL + 6) return false;
    this._triView = TRI_ORDER[(TRI_ORDER.indexOf(this._triView ?? TRI_ORDER[0]) + 1) % TRI_ORDER.length];
    this.reveal(this._curN);
    this._toast?.({
      7: 'Triangles: fish — in font weights, light / regular / bold by the day\'s volume vs its 50-bar average; italic gap days, ligature groups',
      9: 'Triangles: fish — one weight; gap days tilted (italic), contained days grouped as ligatures',
      10: 'Triangles: fish — gap days marked by bubbles behind the jump: under the fish after a gap up, over it after a gap down, more the bigger the gap',
      11: 'Triangles: fish — gap days marked by a diacritic, ˆ above a gap up, ˇ below a gap down',
    }[this._triView] ?? 'Triangles');
    return true;
  }

  clickRibbonAt(x, y) {
    if (this._candleStyle !== 'ribbon2' || !this._engine || this._curN < 0) return false;
    const i = this.barIndexAtX(x);
    if (i == null || i > this._curN) return false;
    const yH = this._candles.priceToCoordinate(this._engine._highs[i]), yL = this._candles.priceToCoordinate(this._engine._lows[i]);
    if (yH == null || yL == null || y < yH - 6 || y > yL + 6) return false;
    const order = ['stems', 'lines', 'plain', 'color'];
    this._ribbonView = order[(order.indexOf(this._ribbonView ?? 'stems') + 1) % order.length];
    this.reveal(this._curN);
    this._toast?.({ lines: 'Ribbon: lines — monochrome: grey high / low, the cost-basis line, and a dot at each close (filled above the cost basis, a ring below)',
                    stems: 'Ribbon: stems — each close a ring with its wick up and down, teal / red, and the cost-basis line through the wicks',
                    plain: 'Ribbon: plain — monochrome: the grey glow, a white line through the closes, a white circle from each close to its cost basis, the dot filled above the cost basis / a ring below',
                    color: 'Ribbon: zones — teal overbought / red oversold glow, the ribbon and dots by which zone the close leans into, dot size by volume' }[this._ribbonView]);
    return true;
  }

  clickVpsplitAt(x, y) {
    if (this._candleMode !== 'vpsplit' || !this._engine || this._curN < 0) return false;
    const i = this.barIndexAtX(x);
    const a = this._candleRefIdx ?? this._engine.referenceAnchorIdx();
    const top = this._candleEndIdx != null ? Math.min(this._candleEndIdx, this._curN) : this._curN;
    if (i == null || a == null || i < a || i > top) return false;
    const yH = this._candles.priceToCoordinate(this._engine._highs[i]), yL = this._candles.priceToCoordinate(this._engine._lows[i]);
    if (yH == null || yL == null || y < yH - 4 || y > yL + 4) return false;
    this._vpsplitRelvol = !this._vpsplitRelvol;
    this.reveal(this._curN);
    return true;
  }

  /** Click at chart-local (x, y) on a '.' / Shift+. anchor or Alt+. fan candle: its next base color. True if one was hit. */
  cycleAnchorColorAt(x, y) {
    const hit = !!this._engine?.cycleAnchorColorAt(x, y);
    if (hit) this._refreshCandleTint();
    return hit;
  }

  /** Click at chart-local (x, y) on a Ctrl+. ranked fan: toggle its support / resistance coloring. True if one was hit. */
  /** Click at chart-local (x, y) on a candle (within its high–low): plain
   * candles faded (see-through, so drawings read through the price action)
   * ↔ normal, until the page reloads (not on the Ctrl+Z / Shift+X undo stack —
   * candle styles stay as clicked). Last in the click chain — anything else under the
   * click goes first. True if a candle was hit. */
  toggleFaintAt(x, y) {
    if (!this._engine || this._curN < 0) return false;
    const i = this.barIndexAtX(x);
    if (i == null || i > this._curN) return false;
    const yH = this._candles.priceToCoordinate(this._engine._highs[i]), yL = this._candles.priceToCoordinate(this._engine._lows[i]);
    if (yH == null || yL == null || y < yH - 4 || y > yL + 4) return false;
    if (this._isCost()) {   // the Cost basis set: fish / diamonds, each plain or faded
      this._setCostView(((this._costView ?? 0) + 1) % COST_SET.length);
      this._toast?.(`Cost basis: ${COST_SET[this._costView].label}`);
      return true;
    }
    if (this._candleStyle === 'mono') {   // Monochrome: its next view
      this._monoView = ((this._monoView ?? 0) + 1) % MONO_SET.length;
      if (this._curN >= 0) this.reveal(this._curN);
      this._toast?.(`Monochrome: ${MONO_SET[this._monoView].label}`);
      return true;
    }
    if (this._candleStyle === 'wavecb') {   // Wave + cost basis: curves / tape, each plain or faded
      this._setWaveView(((this._waveView ?? 0) + 1) % WAVE_SET.length);
      this._toast?.(`Wave: ${WAVE_SET[this._waveView].label}`);
      return true;
    }
    if (this._isNormal()) {   // the normal-candle set: its next view
      this._setNormalView(((this._normalView ?? 0) + 1) % NORMAL_SET.length);
      this._toast?.(`Candles: ${NORMAL_SET[this._normalView].label}`);
      return true;
    }
    this._setFaint(!this._faint);
    return true;
  }

  _setCostView(k) {
    this._costView = k;
    const v = COST_SET[k];
    this._candleStyle = v.style; this._faint = v.faint;
    if (this._curN >= 0) this.reveal(this._curN);
  }

  _setWaveView(k) {
    this._waveView = k;
    this._faint = WAVE_SET[k].faint;
    if (this._curN >= 0) this.reveal(this._curN);
  }

  _setNormalView(k) {
    this._normalView = k;
    const v = NORMAL_SET[k];
    this._candleStyle = v.style; this._faint = v.faint;
    if (this._curN >= 0) this.reveal(this._curN);
  }

  _setFaint(on) {
    this._faint = on;
    if (this._curN >= 0) this.reveal(this._curN);
  }

  /** The candle style (CANDLE_STYLES id), set from the indicator menu's Candles ⚙ — remembered. */
  get candleStyle() { return this._isNormal() ? 'standard' : this._isCost() ? 'tri' : this._candleStyle; }
  _isNormal() { return NORMAL_SET.some(v => v.style === this._candleStyle); }
  _isCost() { return COST_SET.some(v => v.style === this._candleStyle); }
  setCandleStyle(id) {
    if (!CANDLE_STYLE_IDS.includes(id) || id === this.candleStyle) return;
    if (id === 'standard') {   // back to the normal set, on its remembered view
      const v = NORMAL_SET[this._normalView ?? 0];
      this._candleStyle = v.style; this._faint = v.faint;
    } else if (id === 'tri') {   // the Cost basis set, on its current view
      const v = COST_SET[this._costView ?? 0];
      this._candleStyle = v.style; this._faint = v.faint;
    } else { this._candleStyle = id; this._faint = false; if (id === 'wavecb') this._waveView = 0; if (id === 'mono') this._monoView = 0; }
        if (this._curN >= 0) this.reveal(this._curN);
    window.dispatchEvent(new CustomEvent('candlestylechange', { detail: id }));   // an open indicator menu re-renders
  }

  /** Shift+L: the next candle style, with a note on the chart. */
  cycleCandleStyle() {
    const next = CANDLE_STYLES[(CANDLE_STYLE_IDS.indexOf(this.candleStyle) + 1) % CANDLE_STYLES.length];
    this.setCandleStyle(next.id);
    this._toast?.(`Candle style: ${next.label}`);
  }

  toggleFanSrAt(x, y) {
    const hit = !!this._engine?.toggleFanSrAt(x, y);
    if (hit) this._refreshCandleTint();
    return hit;
  }

  /** Undo the most recently placed manual aVWAP anchor (LIFO). Returns the removed bar index, or null if none. */
  undoManualAnchor() {
    if (!this._engine) return null;
    const r = this._engine.undoManualAnchor();
    if (r?.candle) {                         // a Shift+K step — restore the state before it
      this._setCandleState(r.candle.mode, r.candle.refIdx, r.candle.endIdx, !!r.candle.sliced);
      return null;
    }
    if (r?.density) {                        // a Alt+H profile — remove it (a redrawn Shift+H pinch: restore it as it was)
      const prev = r.density.prev;
      this._densities = prev ? (this._densities ?? []).map(p => (p.id === prev.id ? prev : p))
        : (this._densities ?? []).filter(p => p.id !== r.density.id);
      if (this._curN >= 0) this.reveal(this._curN);
      return null;
    }
    this._refreshCandleTint();
    return r;
  }

  /** Create a manual anchor spanning the fixed range [startIdx, candle under x] — withStdev/withProfile same meaning as toggleManualAnchorAtX. Used by ',' then '.', and ',' then '<' for the Volume Profile pairing (see replay.js). */
  createRangedAnchorAtX(startIdx, x, withStdev = false, withProfile = false) {
    if (!this._engine) return null;
    const barIdx = this.barIndexAtX(x);
    if (barIdx == null) return null;
    const r = this._engine.createRangedManualAnchor(startIdx, barIdx, withStdev, withProfile);
    this._refreshCandleTint();
    return r;
  }

  // ── Live candle coloring (Shift+K) ───────────────────────────────────────

  /** Whether the live candle coloring is drawn sliced (Shift+J). */
  get candleSliced() { return this._candleSliced; }

  /** Advance to the next of CANDLE_MODES and redraw. Entering 'sigma'
   * anchors its reference aVWAP at the candle under x (#chart-local px, the
   * last mouse position), if any. Returns the new mode. */
  cycleCandleMode(x = null, sliced = false, modes = CANDLE_MODES, y = null) {
    if (modes === 'dist') modes = DIST_MODES;     // Shift+N's cycle
    const prev = { mode: this._candleMode, refIdx: this._candleRefIdx, endIdx: this._candleEndIdx, sliced: this._candleSliced };
    const hoveredNow = x != null ? this.barIndexAtX(x) : null;
    // A ranged coloring (',' then Shift+K) stays in force while the mouse is
    // inside its range or off the chart — cycling keeps the range.
    const inRange = this._candleEndIdx != null && (hoveredNow == null
      || (hoveredNow >= this._candleRefIdx && hoveredNow <= this._candleEndIdx));
    // Shift+N over its own distribution as drawn (its POC lines / value
    // areas, poc_fan.js hitTest) is that distribution, wherever along it:
    // it steps on instead of re-anchoring on the hovered candle.
    const onDist = modes === DIST_MODES && DIST_MODES.includes(this._candleMode) && this._candleMode !== 'standard'
      && x != null && y != null && !!this._pocFanPrim?.hitTest(x, y);
    const newCandle = !inRange && !onDist && this._candleMode !== 'standard' && hoveredNow != null && this._candleRefIdx != null
      && Math.abs(hoveredNow - this._candleRefIdx) > CANDLE_REANCHOR_BARS;
    // The other key (Shift+K whole ↔ Shift+J sliced) on the same coloring
    // just switches its drawing — same mode, same anchor / range.
    if (sliced !== this._candleSliced && this._candleMode !== 'standard' && !newCandle) {
      this._setCandleState(this._candleMode, this._candleRefIdx, this._candleEndIdx, sliced);
      return this._candleMode;
    }
    // A different candle restarts the wheel at its first colored mode;
    // otherwise advance.
    // From the other cycle's coloring (Shift+K ↔ Shift+N), start this one.
    const at = modes.indexOf(this._candleMode);
    this._candleMode = newCandle || at < 0
      ? modes[1]
      : modes[(at + 1) % modes.length];
    // Anchor at the hovered candle; mouse off the chart keeps the anchor
    // already in use (σ → relvol), else none (falls back per mode).
    const keepRange = (inRange || onDist) && this._candleMode !== 'standard';
    const refIdx = this._candleMode === 'standard' ? null
      : keepRange ? this._candleRefIdx : (hoveredNow ?? this._candleRefIdx);
    const endIdx = keepRange ? this._candleEndIdx : null;
    // Shift+N's pinch step: the side the anchor candle takes (its high or
    // low, by the mouse's height over it — _pinchSideAt), set where it's anchored.
    if (modes === DIST_MODES && !keepRange && refIdx != null && refIdx === hoveredNow) this._candlePinchSide = { a: refIdx, side: this._pinchSideAt(refIdx, y) };
    // Switching a coloring on (from standard) or re-anchoring it is an undo
    // step (Shift+X / Ctrl+Z restore `prev`); cycling σ → relvol → standard
    // on the same anchor isn't.
    // Switching from the other cycle (Shift+K ↔ Shift+N) is one too.
    if ((prev.mode === 'standard' && this._candleMode !== 'standard') || newCandle || (at < 0 && prev.mode !== 'standard')) {
      this._engine?.pushUndoStep({ candle: prev });
    }
    const mode = this._candleMode;
    this._candleMode = prev.mode;            // _setCandleState applies the change
    this._setCandleState(mode, refIdx, endIdx, sliced);
    return this._candleMode;
  }

  /** ',' then Shift+K: candle coloring over the fixed range [range start,
   * candle under x] only — every mode computed from that range alone (σ from
   * an aVWAP anchored at its start and ending at its end, relative volume vs
   * the range's average, the HVN / LVN split from the range's own Volume
   * Profile); candles outside it stay standard. A new range starts at the
   * first colored mode; the same range again advances the mode (as does a
   * plain Shift+K with the mouse inside it). Start and end within
   * CANDLE_REANCHOR_BARS → a plain Shift+K there. Returns the new mode, or
   * null if x isn't over a candle. */
  setCandleRangeAtX(startIdx, x, sliced = false, modes = CANDLE_MODES) {
    if (modes === 'dist') modes = DIST_MODES;
    const b = this.barIndexAtX(x);
    if (b == null) return null;
    const lo = Math.min(startIdx, b), hi = Math.max(startIdx, b);
    if (hi - lo <= CANDLE_REANCHOR_BARS) return this.cycleCandleMode(x, sliced, modes);
    const prev = { mode: this._candleMode, refIdx: this._candleRefIdx, endIdx: this._candleEndIdx, sliced: this._candleSliced };
    const same = prev.mode !== 'standard' && prev.refIdx === lo && prev.endIdx === hi;
    if (same && sliced !== prev.sliced) {            // other key, same range: switch drawing only
      this._setCandleState(prev.mode, lo, hi, sliced);
      return this._candleMode;
    }
    const at = modes.indexOf(prev.mode);
    const mode = same && at >= 0 ? modes[(at + 1) % modes.length] : modes[1];
    if (!same) this._engine?.pushUndoStep({ candle: prev });
    this._setCandleState(mode, mode === 'standard' ? null : lo, mode === 'standard' ? null : hi, sliced);
    return this._candleMode;
  }

  /** Apply a candle mode + anchor, redraw. */
  _setCandleState(mode, refIdx, endIdx = null, sliced = this._candleSliced) {
    this._candleMode = mode;
    this._candleSliced = mode !== 'standard' && sliced;
    this._candleRefIdx = mode === 'standard' ? null : refIdx;
    this._candleEndIdx = mode === 'standard' || refIdx == null ? null : endIdx;
    if (this._curN >= 0) this.reveal(this._curN);
  }

  /** The 'sigma' reference depends on manual anchors — redraw after they change. */
  _refreshCandleTint() {
    // The Shift+N weighted distribution follows the newest Ctrl+. fan too.
    if ((this._candleMode === 'sigma' || DIST_MODES.includes(this._candleMode)) && this._candleMode !== 'standard' && this._curN >= 0) { this.reveal(this._curN); return; }
    // The '.' / Shift+. anchor candles changed (one placed, removed or recolored).
    const sig = this._engine?.dotAnchors?.();
    const key = sig ? [...sig].sort((a, b) => a[0] - b[0]).join(';') : '';
    if (key !== (this._sigAnchorKey ?? '') && this._curN >= 0) this.reveal(this._curN);
  }

  /** Per-bar body color function for the current candle mode, or null
   * ('standard', or no reference anchor yet in 'sigma'). */
  _candleBodyTint(n) {
    // Ranged coloring (',' then Shift+K): everything computed up to the
    // range's end (or the current bar, if earlier), candles after it untinted.
    const top = this._candleEndIdx != null ? Math.min(this._candleEndIdx, n) : n;
    // Shift+J slices: set below per mode when sliced (CandleSlicePrimitive).
    this._candleSlice = null;
    this._knotSliced = false;   // set by _knotComboTint
    this._lambda = null;   // set by the 'lambda' mode below, read by _revealLambdaOverlay
    // A profile-based slice colorer: price → its level in a CANDLE_SLICE_BINS
    // profile of [a, top] → levelColor(share of the POC, is the POC).
    const vpSlices = (a, levelColor) => {
      const vp = this._engine._vpHistogram(a, top, CANDLE_SLICE_BINS);
      if (!vp) return;
      const { priceMin, binSize, bins } = vp, poc = Math.max(...bins);
      if (!(poc > 0)) return;
      this._candleSlice = { from: a, to: top, colorAt: (i, p) => {
        const b = Math.floor((p - priceMin) / binSize);
        return b < 0 || b >= bins.length ? null : levelColor(bins[b] / poc, bins[b] === poc);
      } };
    };
    this._dist = null;     // set by the Shift+N modes, read by _revealDistOverlay
    this._pocFan = null;   // set by 'dpoc' / 'dpicks', read by PocFanPrimitive
    if (DIST_MODES.includes(this._candleMode) && this._candleMode !== 'standard') return this._distTint(n, top);
    if (this._candleMode === 'standard') return this._knotComboTint(n);   // Shift+B combo step's own candles, if one is up
    if (this._candleMode === 'sigma') {
      // Hover-set anchor (Shift+K), else the latest stdev-band / manual anchor.
      const ref = this._candleRefIdx != null
        ? (this._candleRefIdx <= n ? this._engine?._stdevCloudData(this._candleRefIdx, top) : null)
        : this._engine?.sigmaReference(n);
      if (!ref) return null;
      // price → its σ distance from bar i's aVWAP, or null outside the reference.
      const zAt = (i, price) => {
        const j = i - ref.from;
        if (j < 0 || j >= ref.vwap.length) return null;
        const v = ref.vwap[j], d = ref.sd[j];
        if (Number.isNaN(v) || !(d > 0)) return null;
        return (price - v) / d;
      };
      const fillOf = sigmaFillOf, edgeOf = sigmaEdgeOf;
      if (this._candleSliced) this._candleSlice = {
        from: ref.from, to: ref.from + ref.vwap.length - 1,
        colorAt: (i, p) => { const z = zAt(i, p); return z == null ? null : fillOf(z); },
        wickAt: (i, p) => { const z = zAt(i, p); return z == null ? null : edgeOf(z); },     // wicks: each price's border color
        edgeAt: (i, close) => { const z = zAt(i, close); return z == null ? null : edgeOf(z); },   // body outline: the close's zone
      };
      return (i, e) => {
        const z = zAt(i, e.close);
        if (z == null) return null;
        const edge = edgeOf(z);
        return { fill: fillOf(z), edge, wick: edge };
      };
    }
    // The HVN / LVN split's click view (_vpsplitRelvol, clickVpsplitAt):
    // relative volume instead — the 'relvol' branch below.
    if (this._candleMode === 'vpsplit' && !this._vpsplitRelvol) {
      const a = this._candleRefIdx ?? this._engine?.referenceAnchorIdx();
      if (a == null || a > n || !this._engine) return null;
      if (this._candleSliced) vpSlices(a, (sh, isPoc) => isPoc ? C_CANDLE_POC
        : `rgba(${sh >= 0.5 ? RGB_VOLUME : RGB_LVN},${(CANDLE_SPLIT_ALPHA_MIN + (1 - CANDLE_SPLIT_ALPHA_MIN) * Math.min(1, Math.abs(sh - 0.5) * 2)).toFixed(3)})`);
      const vp = this._engine._vpHistogram(a, top, CANDLE_VP_BINS);
      if (!vp) return null;
      const { priceMin, binSize, bins } = vp;
      const poc = Math.max(...bins);
      if (!(poc > 0)) return null;
      return (i, e) => {
        if (i < a || i > top) return null;
        const bin = Math.min(bins.length - 1, Math.max(0, Math.floor((e.close - priceMin) / binSize)));
        const s = bins[bin] / poc;                       // 0..1 of the POC
        const t = Math.min(1, Math.abs(s - 0.5) * 2);    // distance from the midpoint
        const alpha = (CANDLE_SPLIT_ALPHA_MIN + (1 - CANDLE_SPLIT_ALPHA_MIN) * t).toFixed(3);
        const isPoc = bins[bin] === poc, rgb = s >= 0.5 ? RGB_VOLUME : RGB_LVN;
        const body = isPoc ? C_CANDLE_POC : `rgba(${rgb},${alpha})`;
        const edge = isPoc ? C_CANDLE_POC : `rgba(${rgb},${CANDLE_SPLIT_EDGE_ALPHA})`;
        return { fill: body, edge, wick: edge };
      };
    }
    // A rejection profile's price → { d, t, long } (t = D / the longest bar,
    // long = past DIFF_MIN_LENGTH of it — the bars the profile draws unfaded),
    // or null outside the profile.
    const rejLevelOf = rp => p => {
      const b = Math.min(rp.D.length - 1, Math.floor((p - rp.priceMin) / rp.binSize));
      if (b < 0) return null;
      const d = rp.D[b];
      return { d, t: rp.posMax > 0 ? d / rp.posMax : 0, long: d > 0 && d > rp.longMin };
    };
    // Its strength on the candles: -1 no bar; 0 … CANDLE_REJECT_SHORT_T a
    // faded (short) bar; CANDLE_REJECT_LONG_T … 1 a long bar, by its length.
    const rejStrength = lv => {
      if (!(lv.d > 0)) return -1;
      const L = DIFF_MIN_LENGTH;
      if (!lv.long) return CANDLE_REJECT_SHORT_T * Math.min(1, lv.t / L);
      return CANDLE_REJECT_LONG_T + (1 - CANDLE_REJECT_LONG_T) * Math.min(1, (lv.t - L) / (1 - L));
    };
    if (this._candleMode === 'reject') {
      const a = this._candleRefIdx ?? this._engine?.referenceAnchorIdx();
      if (a == null || a > n || !this._engine) return null;
      const rgbaOf = (s, alpha) => lerpRgb(RGB_REJECT_LO, RGB_REJECT_HI, s).replace('rgb(', 'rgba(').replace(')', `,${alpha.toFixed(3)})`);
      // Short bars: faint (CANDLE_REJECT_FADED_ALPHA); long bars: grey → white, opaque.
      const fillOf = s => s < 0 ? C_REJECT_NONE
        : rgbaOf(s, s < CANDLE_REJECT_LONG_T ? CANDLE_REJECT_FADED_ALPHA : CANDLE_REJECT_ALPHA_MIN + (1 - CANDLE_REJECT_ALPHA_MIN) * s);
      const edgeOf = s => s < 0 ? C_REJECT_NONE_EDGE
        : rgbaOf(s, s < CANDLE_REJECT_LONG_T ? CANDLE_REJECT_FADED_EDGE_ALPHA : Math.max(CANDLE_REJECT_EDGE_ALPHA, s));
      if (this._candleSliced) {
        const rp = this._engine.rejectionProfile(a, top, CANDLE_SLICE_BINS);
        if (rp) {
          const at = rejLevelOf(rp);
          const edgeAtP = p => { const lv = at(p); return lv == null ? null : edgeOf(rejStrength(lv)); };
          this._candleSlice = { from: a, to: top,
            colorAt: (i, p) => { const lv = at(p); return lv == null ? null : fillOf(rejStrength(lv)); },
            // Wicks and the body outline in the edge colors, so the black
            // (no-bar) parts keep the candle's shape on the dark background.
            wickAt: (i, p) => edgeAtP(p),
            edgeAt: (i, close) => edgeAtP(close),
          };
        }
      }
      const rp = this._engine.rejectionProfile(a, top, CANDLE_REJECT_BINS);
      if (!rp) return null;
      const at = rejLevelOf(rp);
      return (i, e) => {
        if (i < a || i > top) return null;
        const lv = at(e.close);
        if (lv == null) return null;
        const s = rejStrength(lv), edge = edgeOf(s);
        return { fill: fillOf(s), edge, wick: edge };
      };
    }
    if (this._candleMode === 'liqvol') {
      const a = this._candleRefIdx ?? this._engine?.referenceAnchorIdx();
      if (a == null || a > n || !this._engine) return null;
      // A liquidity vs volume profile's price → { rgb, s (|D| / the largest), vol } or
      // null outside it; rgb null where the level has no bar.
      const levelOf = lp => p => {
        const b = Math.min(lp.D.length - 1, Math.floor((p - lp.priceMin) / lp.binSize));
        if (b < 0) return null;
        return { rgb: lp.rgb[lp.cls[b]], s: lp.max > 0 ? Math.abs(lp.D[b]) / lp.max : 0, vol: lp.D[b] < 0 };
      };
      // Orange / yellow ramp CANDLE_LIQVOL_ALPHA_MIN → opaque by the bar's length;
      // volume-only grey stays dim (up to CANDLE_LIQVOL_DIM_MAX).
      const fillOf = lv => !lv.rgb ? C_REJECT_NONE
        : `rgba(${lv.rgb},${(lv.vol ? CANDLE_LIQVOL_DIM_MAX * (0.4 + 0.6 * lv.s) : CANDLE_LIQVOL_ALPHA_MIN + (1 - CANDLE_LIQVOL_ALPHA_MIN) * lv.s).toFixed(3)})`;
      const edgeOf = lv => !lv.rgb ? C_REJECT_NONE_EDGE
        : `rgba(${lv.rgb},${lv.vol ? CANDLE_LIQVOL_DIM_EDGE : CANDLE_SPLIT_EDGE_ALPHA})`;
      if (this._candleSliced) {
        const lp = this._engine.liqVolProfile(a, top, CANDLE_SLICE_BINS);
        if (lp) {
          const at = levelOf(lp);
          const edgeAtP = p => { const lv = at(p); return lv == null ? null : edgeOf(lv); };
          this._candleSlice = { from: a, to: top,
            colorAt: (i, p) => { const lv = at(p); return lv == null ? null : fillOf(lv); },
            wickAt: (i, p) => edgeAtP(p),               // as 'reject': edge colors keep black parts visible
            edgeAt: (i, close) => edgeAtP(close),
          };
        }
      }
      const lp = this._engine.liqVolProfile(a, top, CANDLE_REJECT_BINS);
      if (!lp) return null;
      const at = levelOf(lp);
      return (i, e) => {
        if (i < a || i > top) return null;
        const lv = at(e.close);
        if (lv == null) return null;
        const edge = edgeOf(lv);
        return { fill: fillOf(lv), edge, wick: edge };
      };
    }
    if (this._candleMode === 'qqemod') {
      if (!this._qqe) this._qqe = buildQqemod(this._bars.map(b => b.Close ?? b.close));
      const q = this._qqe;
      // From the anchor on (or the ',' range), like the other modes — the
      // states themselves still come from the whole history before it.
      const a = this._candleRefIdx ?? this._engine?.referenceAnchorIdx();
      if (a == null || a > n) return null;
      const opaque = c => c.replace(/,[\d.]+\)$/, ',1)');
      const upOf = i => { const b = this._bars[i]; return (b.Close ?? b.close) >= (b.Open ?? b.open); };
      if (this._candleSliced) this._candleSlice = {
        from: a, to: top,
        colorAt: (i, p) => QQE_FILLS[q.whatIf(i, p)] ?? C_QQE_SLICE_NONE,
        // Wicks are 1px — the translucent fills vanish there, so the opaque shade.
        wickAt: (i, p) => { const c = QQE_FILLS[q.whatIf(i, p)]; return c ? opaque(c) : C_QQE_WICK_NONE; },
        edgeAt: i => { const c = QQE_FILLS[q.stateAt(i)]; return c ? opaque(c) : (upOf(i) ? C_UP : C_DOWN); },
      };
      return (i, e) => {
        if (i < a || i > top) return null;
        const c = QQE_FILLS[q.stateAt(i)];
        if (!c) { const ud = e.close >= e.open ? C_UP : C_DOWN; return { fill: 'rgba(0,0,0,0)', edge: ud, wick: ud }; }
        return { fill: c, edge: opaque(c), wick: opaque(c) };
      };
    }
    if (this._candleMode === 'knots') return this._knotTint(n, top);
    if (this._candleMode === 'pulse') {
      const a = this._candleRefIdx ?? this._engine?.referenceAnchorIdx();
      if (a == null || a > n || !this._engine) return null;
      const { level, spike } = this._engine.volumePulse();
      const [e0, e1] = CANDLE_PULSE_EDGE;
      return (i, e) => {
        if (i < a || i > top) return null;
        return {
          fill: pulseSpikeColor(spike[i]),
          edge: `rgba(${RGB_VOLUME},${(e0 + (e1 - e0) * pulseLevel(level[i])).toFixed(3)})`,
          wick: e.close >= e.open ? C_UP : C_DOWN,
        };
      };
    }
    if (this._candleMode === 'relvol' || (this._candleMode === 'vpsplit' && this._vpsplitRelvol)) {
      const a = this._candleRefIdx ?? this._engine?.referenceAnchorIdx();
      if (a == null || a > n) return null;
      if (!this._volCum) {
        let sum = 0;
        this._volCum = this._bars.map(b => (sum += (b.Volume ?? b.volume ?? 0)));
      }
      const avg = (this._volCum[top] - (a > 0 ? this._volCum[a - 1] : 0)) / (top - a + 1);
      if (!(avg > 0)) return null;
      // Sliced: the plain profile of [a, top] inside the candles.
      if (this._candleSliced) vpSlices(a, sh => `rgba(${RGB_VOLUME},${(CANDLE_SLICE_VP_ALPHA_MIN + (1 - CANDLE_SLICE_VP_ALPHA_MIN) * sh).toFixed(3)})`);
      return (i, e) => {
        if (i < a || i > top) return null;
        const b = this._bars[i];
        const vol = b.Volume ?? b.volume ?? 0;
        return { ...this._volumeRampBody(vol, avg), wick: e.close >= e.open ? C_UP : C_DOWN };
      };
    }
    if (this._candleMode === 'lambda') {
      const a = this._candleRefIdx ?? this._engine?.referenceAnchorIdx();
      if (a == null || a > n) return null;
      const lr = this._lambdaFor(a);
      this._lambda = { lr, a, top };
      // band: the bar touches the aVWAP band → the bright palette.
      const rgba = (q, al, band) => `rgba(${(band && LAMBDA_BAND_COLORS[q] || LAMBDA_COLORS[q]).join(',')},${al})`;
      const fillOf = (q, up, band) => q === 'forming' || q === 'broken' ? 'rgba(0,0,0,0)'
        : q === 'push' ? rgba(q, LAMBDA_PUSH_ALPHA[up ? 1 : 0])
        : rgba(q, up ? LAMBDA_UP_ALPHA : LAMBDA_DOWN_ALPHA, band);
      const edgeOf = (q, band) => rgba(q, q === 'push' ? 0.85 : 1, band);
      if (this._candleSliced) this._candleSlice = {
        from: a, to: top,
        colorAt: (i, p) => { const w = lr.whatIf(i, p); return w ? fillOf(w.quadrant, false, w.atBand) : null; },
        wickAt: (i, p) => { const w = lr.whatIf(i, p); return w ? edgeOf(w.quadrant, w.atBand) : null; },
        edgeAt: i => { const r = lr.out[i - a]; return r ? edgeOf(r.quadrant, r.atBand) : null; },
      };
      return (i, e) => {
        if (i < a || i > top) return null;
        const r = lr.out[i - a];
        if (!r) return null;
        const edge = edgeOf(r.quadrant, r.atBand);
        return { fill: fillOf(r.quadrant, e.close >= e.open, r.atBand), edge, wick: edge };
      };
    }
    return null;
  }

  /** 'knots' candle mode (see RGB_KNOT_C): the aVWAP knots of the fan from
   * the anchor, per candle of [a, top], each bar's crossings classed against
   * the fan's stack order τ as of that bar — with it (continuation: neon
   * aqua up, neon red down) or against it (a turn: lime up, magenta down).
   * Whole (Shift+K): a burst (the bar's crossings, as a share of the
   * largest bar's so far, past |τ|, at least KNOT_C_TANGLED) solid; a bar
   * with crossings short of that filled faintly in its class, stronger the
   * nearer it came (KNOT_C_BUILD); no crossings, a grey outline. Sliced
   * (Shift+J): each price inside the candle by the crossings at that price
   * that bar (KNOT_C_SLICE_ATR levels), stronger the more weight there; the
   * rest faint grey, the body outlined in its class on a burst, else grey. */
  _knotTint(n, top) {
    const a = this._candleRefIdx ?? this._engine?.referenceAnchorIdx();
    if (a == null || a > n || !this._engine?._cumVol || !this._knotPrim) return null;
    const E = this._engine, C = this._knotPrim._knots(E, a, top), R = RGB_KNOT_C;
    const quiet = { fill: 'rgba(0,0,0,0)', edge: C_KNOT_C_QUIET, wick: C_KNOT_C_QUIET };
    const tauAt = i => (i - a >= KNOT_C_TAU_MIN ? C.tau.get(i) ?? null : null);
    // The class color of a crossing (or a bar's dominant side) at bar i.
    const rgbOf = (i, up) => {
      const tau = tauAt(i);
      if (tau == null) return up ? R.plainUp : R.plainDn;
      return up === (tau >= 0) ? (up ? R.contUp : R.contDn) : (up ? R.turnUp : R.turnDn);
    };
    // The whole bar: { rgb, k } — k 1 for a burst, KNOT_C_BUILD's range short of one — or null.
    const barClass = i => {
      const m = C.maxAt?.get(i) || 0, P = C.per.get(i);
      if (!P || !m || !(P.up + P.dn > 0)) return null;
      const U = P.up / m, D = P.dn / m, up = U >= D, size = Math.max(U, D);
      const th = Math.max(Math.abs(tauAt(i) ?? 0), KNOT_C_TANGLED);
      const k = size > th ? 1 : KNOT_C_BUILD[0] + (KNOT_C_BUILD[1] - KNOT_C_BUILD[0]) * Math.min(1, size / th);
      return { rgb: rgbOf(i, up), k };
    };
    if (this._candleSliced) {
      // Per bar: its crossings by price level, each level's up and down weight.
      let SC = this._knotSliceCache;
      if (!SC || SC.C !== C) SC = this._knotSliceCache = { C, at: new Map(), nx: 0 };
      const atrA = E._getAtr(14);
      const levelsAt = i => {
        if (SC.at.has(i)) return SC.at.get(i);
        const bw = atrA[i] > 0 ? atrA[i] * KNOT_C_SLICE_ATR : 0, L = new Map();
        if (bw > 0) {
          // C.xs is in bar order: binary-search the first crossing of bar i.
          let lo = 0, hi = C.xs.length;
          while (lo < hi) { const md = (lo + hi) >> 1; if (C.xs[md].x <= i - 1) lo = md + 1; else hi = md; }
          for (let k = lo; k < C.xs.length && C.xs[k].x <= i; k++) {
            const X = C.xs[k], b = Math.floor(X.p / bw), r = L.get(b) ?? L.set(b, { up: 0, dn: 0 }).get(b);
            if (X.up) r.up += X.w; else r.dn += X.w;
          }
        }
        const out = { bw, L };
        SC.at.set(i, out);
        return out;
      };
      const sliceAt = (i, p) => {
        if (i < a || i > top) return null;
        const { bw, L } = levelsAt(i), m = C.maxAt?.get(i) || 0;
        const r = bw > 0 && m > 0 ? L.get(Math.floor(p / bw)) : null;
        if (!r) return C_KNOT_C_SLICE_BG;
        const w = r.up + r.dn, f = Math.min(1, w / (m * KNOT_C_SLICE_FULL));
        return `rgba(${rgbOf(i, r.up >= r.dn)},${(KNOT_C_SLICE_ALPHA[0] + (KNOT_C_SLICE_ALPHA[1] - KNOT_C_SLICE_ALPHA[0]) * f).toFixed(3)})`;
      };
      this._candleSlice = { from: a, to: top, colorAt: sliceAt, wickAt: sliceAt,
        edgeAt: i => { const c = barClass(i); return c?.k === 1 ? `rgba(${c.rgb},1)` : C_KNOT_C_QUIET; } };   // bursts outlined in their class, the rest grey
    }
    return i => {
      if (i < a || i > top) return null;
      const c = barClass(i);
      if (!c) return quiet;
      if (c.k === 1) { const s = `rgba(${c.rgb},1)`; return { fill: s, edge: s, wick: s }; }
      const edge = `rgba(${c.rgb},${c.k.toFixed(3)})`;
      return { fill: `rgba(${c.rgb},${c.k.toFixed(3)})`, edge, wick: edge };
    };
  }

  /** Shift+N 'dpinch' (see DIST_MODES): each bar of [a, top] classed by the
   * pinch breakout read as of that bar — pinch states cached per anchor and
   * extended as replay moves on (as of each bar, so they never change). */
  _pinchTint(a, top) {
    const E = this._engine;
    let Cc = this._pinchTintCache;
    const side = this._candlePinchSide?.a === a ? this._candlePinchSide.side : this._pinchSideAt(a, null);
    if (!Cc || Cc.a !== a || Cc.side !== side || Cc.engine !== E || Cc.bars !== E._bars) Cc = this._pinchTintCache = { a, side, engine: E, bars: E._bars, st: [] };
    for (let t = a + Cc.st.length; t <= top; t++) Cc.st.push(pinchStateAt(E, a, t, side));
    const O = E._opens, C = E._closes, H = E._highs, L = E._lows;
    const dirOf = i => (C[i] > O[i] ? 1 : C[i] < O[i] ? -1 : 0);
    const levels = S => (S?.peaks ? [S.poc, ...S.peaks] : null);
    // Clear of all three POCs (as of S) on side d: green, low above all; red, high below all.
    const clear = (i, d, S) => { const v = levels(S); return !!v && (d > 0 ? L[i] > Math.max(...v) : H[i] < Math.min(...v)); };
    const aligned = (S, d) => S.ks.every(k => k >= DENS_BO_MIN_K) && S.nets.every(x => Math.sign(x) === d);
    const cls = [];
    let run = 0;
    for (let t = a; t <= top; t++) {
      const S = Cc.st[t - a], d = dirOf(t);
      if (d && S?.setup && clear(t, d, S) && !(t > a && dirOf(t - 1) === d && clear(t - 1, d, S)) && aligned(S, d)) {
        cls.push({ c: 'bo', d }); run = d;
      } else if (run && clear(t, run, S)) cls.push({ c: 'hold', d: run });
      else { run = 0; cls.push({ c: S?.setup ? 'coil' : 'none', d: 0 }); }
    }
    const rgba = (rgb, al) => `rgba(${rgb.map(Math.round).join(',')},${Math.max(0, Math.min(1, al)).toFixed(3)})`;
    const mix = (p, q, t) => p.map((x, k) => x + (q[k] - x) * t);
    const toneOf = k => (k.d ? { rgb: RGB_SIGMA_EXTREME[k.d > 0 ? 0 : 1], k: PINCH_TONE_K[k.c] }
      : { rgb: k.c === 'coil' ? RGB_PINCH_COIL : RGB_DIST_GREY, k: PINCH_TONE_K[k.c] });
    const fillOf = t => rgba(t.rgb, t.k);
    const edgeOf = t => rgba(mix(RGB_DIST_GREY, t.rgb, t.k), DIST_EDGE_MIN + (1 - DIST_EDGE_MIN) * t.k);
    const solid = c => ({ fill: c, edge: c, wick: c });
    if (this._candleSliced) this._candleSlice = { from: a, to: top,
      colorAt: (i, p) => {
        const S = Cc.st[i - a], v = levels(S);
        if (!v) return null;
        const hi = Math.max(...v), lo = Math.min(...v), k = S.setup ? 0.75 : 0.2;
        return rgba(p > hi ? RGB_SIGMA_EXTREME[0] : p < lo ? RGB_SIGMA_EXTREME[1] : RGB_PINCH_COIL, k);
      },
      wickAt: i => (cls[i - a] ? edgeOf(toneOf(cls[i - a])) : null),
      edgeAt: i => (cls[i - a] ? edgeOf(toneOf(cls[i - a])) : null),
    };
    return (i, e) => {
      if (i < a || i > top) return null;
      if (i === a) return solid(C_CANDLE_POC);   // the anchor yellow
      const k = cls[i - a];
      if (!k) return null;
      const t = toneOf(k), edge = edgeOf(t);
      return { fill: fillOf(t), edge, wick: edge };
    };
  }

  /** The Shift+N modes (see DIST_MODES): body color function over [a, top]
   * from the anchor's FanDist — body from the weighted distribution, border
   * and wicks from the full one — setting _candleSlice when sliced. */
  _distTint(n, top) {
    const a = this._candleRefIdx ?? this._engine?.referenceAnchorIdx();
    if (a == null || a > n || !this._engine) return null;
    if (this._candleMode === 'dpinch') return this._pinchTint(a, top);
    if (['danchor', 'dhist', 'dpoc', 'dpicks'].includes(this._candleMode)) {
      const P = this._pocFanCache;
      if (P?.a !== a || P.bars !== this._engine._bars || P.engine !== this._engine) this._pocFanCache = new PocFan(this._engine, a);
      this._pocFanCache.extend(top);
      const view = { dpicks: 'picks', danchor: 'anchor', dhist: 'hist' }[this._candleMode] ?? null;
      const picks = view === 'picks' ? this._pocFanCache.picks(top) : null;
      this._pocFan = { fan: this._pocFanCache, top, view, picks, fans: !!(picks && this._pocPickFans),
        more: !!this._pocMore?.[this._candleMode] };
      // The anchor yellow; in the picks view the highest / lowest candle red / teal.
      const solid = c => ({ fill: c, edge: c, wick: c });
      return i => (i === a ? solid(C_CANDLE_POC) : picks && i === picks.max ? solid(C_UP_DOWN_PICK.max)
        : picks && i === picks.min ? solid(C_UP_DOWN_PICK.min) : null);
    }
    const rm = this._engine.rankFanMeasure();
    const measure = rm?.mode ?? 'vol', srView = !!rm?.sr;
    const C = this._distCache;
    if (C?.a !== a || C.measure !== measure || C.srView !== srView) this._distCache = { a, measure, srView, fd: new FanDist(this._engine, a, measure, srView) };
    const fd = this._distCache.fd, mode = this._candleMode;
    fd.extend(top);
    this._dist = { fd, a, top, mode, following: !!rm };
    const W = fd.wtd, F = fd.full, atrA = fd._atr;
    const inRange = i => i >= a && i <= top;
    const rgba = (rgb, al) => `rgba(${rgb.map(Math.round).join(',')},${Math.max(0, Math.min(1, al)).toFixed(3)})`;
    const mix = (p, q, t) => p.map((x, k) => x + (q[k] - x) * t);
    // A tone { rgb, k } (k = strength 0 … 1) → fill: the color at opacity k;
    // edge: from grey toward the color, never fully invisible.
    const fillOf = t => (t ? rgba(t.rgb, t.k) : null);
    const edgeOf = t => (t ? rgba(mix(RGB_DIST_GREY, t.rgb, t.k), DIST_EDGE_MIN + (1 - DIST_EDGE_MIN) * t.k) : null);
    // Body from bodyTone(i, price) (the weighted side), border / wicks from
    // edgeTone(i, price) (the full side); sliced when sliceable.
    const dual = (bodyTone, edgeTone, sliceable) => {
      if (this._candleSliced && sliceable) this._candleSlice = { from: a, to: top,
        colorAt: (i, p) => fillOf(bodyTone(i, p)),
        wickAt: (i, p) => edgeOf(edgeTone(i, p)),
        edgeAt: (i, c) => edgeOf(edgeTone(i, c)),
      };
      return (i, e) => {
        if (!inRange(i)) return null;
        const b = bodyTone(i, e.close);
        if (!b) return null;
        const edge = edgeOf(edgeTone(i, e.close)) ?? C_DIST_MEDIAN;
        return { fill: fillOf(b), edge, wick: edge };
      };
    };
    const per = toneAt => [(i, p) => toneAt(W, i, p), (i, p) => toneAt(F, i, p)];

    if (mode === 'dpos') return dual(...per((D, i, p) => {
      const r = D.pct(i, p);
      if (!r) return null;
      const side = r.p >= 0.5 ? 0 : 1;
      if (r.beyond > 0) return { rgb: mix(RGB_SIGMA_BASE[side], RGB_SIGMA_EXTREME[side], Math.min(1, r.beyond / DIST_BEYOND_FULL)), k: 1 };
      return { rgb: RGB_SIGMA_BASE[side], k: Math.min(1, Math.abs(r.p - 0.5) * 2) };
    }), true);

    if (mode === 'dz') return dual(...per((D, i, p) => {
      if (!D.has(i)) return null;
      const z = (p - D.quantile(i, 0.5)) / D.spread(i, DIST_SD_FLOOR_ATR), side = z >= 0 ? 0 : 1, az = Math.abs(z);
      if (az < CANDLE_SIGMA_OPAQUE) return { rgb: RGB_SIGMA_BASE[side], k: az / CANDLE_SIGMA_OPAQUE };
      return { rgb: mix(RGB_SIGMA_BASE[side], RGB_SIGMA_EXTREME[side], Math.min(1, (az - CANDLE_SIGMA_OPAQUE) / (CANDLE_SIGMA_NEON - CANDLE_SIGMA_OPAQUE))), k: 1 };
    }), true);

    if (mode === 'dsqueeze') return dual(...per((D, i, close) => {
      const j = i - a, w = D.width[j], rk = D.wRank[j];
      if (Number.isNaN(w) || Number.isNaN(rk)) return D.has(i) ? { rgb: RGB_DIST_GREY, k: 0 } : null;
      if (rk <= DIST_SQ_RANK) return { rgb: RGB_DIST_SQUEEZE, k: 0.35 + 0.65 * (1 - rk / DIST_SQ_RANK) };
      const wPrev = i - DIST_SQ_LOOK >= a ? D.width[j - DIST_SQ_LOOK] : NaN;
      const d = wPrev > 0 ? (w - wPrev) / wPrev : 0;
      const side = close >= (D.coreLo[j] + D.coreHi[j]) / 2 ? 0 : 1;
      if (d > 0) for (let b = 1; b <= DIST_SQ_RELEASE; b++) {
        if (j - b >= 0 && D.wRank[j - b] <= DIST_SQ_RANK) return { rgb: RGB_SIGMA_EXTREME[side], k: 1 };
      }
      if (d > DIST_SQ_CHANGE) return { rgb: RGB_SIGMA_BASE[side], k: 0.25 + 0.75 * Math.min(1, d / DIST_SQ_FAST) };
      if (d < -DIST_SQ_CHANGE) return { rgb: RGB_DIST_COIL, k: 0.25 + 0.5 * Math.min(1, -d / DIST_SQ_FAST) };
      return { rgb: RGB_DIST_GREY, k: 0.2 };
    }), false);

    if (mode === 'dtouch') {
      const RGB = { sup: RGB_SIGMA_BASE[0], res: RGB_SIGMA_BASE[1], up: RGB_SIGMA_EXTREME[0], dn: RGB_SIGMA_EXTREME[1] };
      const toneOf = tc => (!tc ? null : !tc.kind ? { rgb: RGB_DIST_GREY, k: 0 }
        : { rgb: RGB[tc.kind], k: 1 - 0.45 * ((tc.rank ?? 1) - 1) / 4 });
      return dual(i => toneOf(fd.tW[i - a]), i => toneOf(fd.tF[i - a]), false);
    }

    if (mode === 'ddense') {
      const lvl = s => ({ rgb: s >= 0.5 ? RGB_VOLUME_ARR : RGB_LVN_ARR, k: CANDLE_SPLIT_ALPHA_MIN + (1 - CANDLE_SPLIT_ALPHA_MIN) * Math.min(1, Math.abs(s - 0.5) * 2) });
      if (this._candleSliced) return dual(...per((D, i, p) => { const d = D.density(i, p); return d == null ? null : lvl(d); }), true);
      return dual(...per((D, i) => { const s = D.dRank[i - a]; return Number.isNaN(s) ? null : lvl(s); }), false);
    }

    if (mode === 'dsplit') {
      const meds = i => (W.has(i) && F.has(i) ? [W.quantile(i, 0.5), F.quantile(i, 0.5)] : null);
      const body = (i, p) => {
        const m = meds(i);
        if (!m) return null;
        const hi = Math.max(...m), lo = Math.min(...m), sd = F.spread(i, DIST_SD_FLOOR_ATR);
        if (p > hi) return { rgb: RGB_SIGMA_BASE[0], k: 0.3 + 0.7 * Math.min(1, (p - hi) / (DIST_SPLIT_FULL * sd)) };
        if (p < lo) return { rgb: RGB_SIGMA_BASE[1], k: 0.3 + 0.7 * Math.min(1, (lo - p) / (DIST_SPLIT_FULL * sd)) };
        const atr = atrA[i] > 0 ? atrA[i] : sd;
        return { rgb: RGB_DIST_SPLIT, k: 0.3 + 0.7 * Math.min(1, (hi - lo) / (DIST_SPLIT_FULL * atr)) };
      };
      const edge = i => {
        const m = meds(i);
        if (!m) return null;
        const atr = atrA[i] > 0 ? atrA[i] : F.spread(i, DIST_SD_FLOOR_ATR);
        return { rgb: RGB_SIGMA_BASE[m[0] >= m[1] ? 0 : 1], k: Math.min(1, Math.abs(m[0] - m[1]) / (DIST_SPLIT_FULL * atr)) };
      };
      return dual(body, edge, true);
    }
    return null;
  }

  /** Shift+N: the full distribution's median (dashed grey) with its 10th /
   * 90th percentiles (dotted), and the weighted one's median (dashed, the
   * measure's color); in 'dsqueeze' the weighted core's edges instead of the
   * percentiles; in 'dtouch' the top lines by the measure as of top. */
  _revealDistOverlay() {
    const D = this._dist;
    const lines = this._distLines ??= {};
    const drop = key => { if (lines[key]) { try { this._chart.removeSeries(lines[key]); } catch (_) {} delete lines[key]; } };
    if (!D) { for (const k of Object.keys(lines)) drop(k); return; }
    const fd = D.fd, m = fd._m;
    const mRgb = DIST_MEASURE_RGB[m] ?? [200, 200, 200];
    const mColor = al => `rgba(${mRgb.join(',')},${al})`;
    const mLabel = `${fd.avg ? 'avg ' : ''}${DIST_MEASURE_LABEL[m] ?? m}${fd.srView ? ' S/R' : ''}${D.following ? '' : ' (default)'}`;
    const mk = (key, color, style, title = '') => {
      const s = lines[key] ??= this._chart.addSeries(LightweightCharts.LineSeries, {
        lineWidth: 1, priceLineVisible: false, crosshairMarkerVisible: false,
      });
      s.applyOptions({ color, lineStyle: style, title, lastValueVisible: !!title });
      return s;
    };
    const timeOf = i => (this._bars[i].Date || this._bars[i].date || '').slice(0, 10);
    const sq = D.mode === 'dsqueeze';
    const specs = [
      ['fq50', i => fd.full.quantile(i, 0.5), C_DIST_MEDIAN, 2, 'full'],
      ['wq50', i => fd.wtd.quantile(i, 0.5), mColor(0.85), 2, mLabel],
      ...(sq
        ? [['clo', i => fd.wtd.coreLo[i - D.a], C_DIST_CORE, 1], ['chi', i => fd.wtd.coreHi[i - D.a], C_DIST_CORE, 1]]
        : [['fq10', i => fd.full.quantile(i, 0.1), C_DIST_BAND, 1], ['fq90', i => fd.full.quantile(i, 0.9), C_DIST_BAND, 1]]),
    ];
    for (const k of sq ? ['fq10', 'fq90'] : ['clo', 'chi']) drop(k);
    for (const [key, at, color, style, title] of specs) {
      const data = [];
      for (let i = D.a; i <= D.top; i++) {
        const v = at(i);
        if (Number.isFinite(v)) data.push({ time: timeOf(i), value: v });
      }
      mk(key, color, style, title).setData(data);
    }
    const strong = D.mode === 'dtouch' ? (fd.tW[D.top - D.a]?.strong ?? []) : [];
    for (let r = 0; r < 5; r++) {
      const key = `s${r}`;
      if (r >= strong.length) { drop(key); continue; }
      const c = strong[r], data = [];
      for (let i = c; i <= D.top; i++) {
        const v = fd.lineAt(c, i);
        if (v != null) data.push({ time: timeOf(i), value: v });
      }
      mk(key, mColor((0.7 - 0.08 * r).toFixed(2)), 0).setData(data);
    }
  }

  /** computeLambdaRatio from anchor a, cached per load / anchor / side (it
   * runs over the whole history — every bar as-of — so replay just slices). */
  _lambdaFor(a) {
    const side = this._lambdaFlip?.a === a ? this._lambdaFlip.side : detectLambdaSide(this._bars, a);
    const key = `${a}|${side}`;
    if (this._lambdaCache?.key !== key) this._lambdaCache = { key, lr: computeLambdaRatio(this._bars, a, side) };
    return this._lambdaCache.lr;
  }

  /** Alt+Shift+K in the 'lambda' mode: read the anchor as the other side
   * (long ↔ short). Returns false outside the mode. */
  flipLambdaSide() {
    if (this._candleMode !== 'lambda' || !this._lambda) return false;
    const a = this._lambda.a;
    this._lambdaFlip = { a, side: this._lambda.lr.side === 'long' ? 'short' : 'long' };
    if (this._curN >= 0) this.reveal(this._curN);
    return true;
  }

  /** The 'lambda' mode's anchor aVWAP (dashed). */
  _revealLambdaOverlay() {
    const L = this._lambda;
    if (!L) {
      if (this._lambdaLine) { this._chart.removeSeries(this._lambdaLine); this._lambdaLine = null; }
      return;
    }
    if (!this._lambdaLine) this._lambdaLine = this._chart.addSeries(LightweightCharts.LineSeries, {
      color: C_LAMBDA_VWAP, lineWidth: 1, lineStyle: 2,
      lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false,
    });
    const data = [];
    for (let i = L.a; i <= L.top; i++) {
      const v = L.lr.vwap[i - L.a];
      if (!Number.isNaN(v)) data.push({ time: (this._bars[i].Date || this._bars[i].date || '').slice(0, 10), value: v });
    }
    this._lambdaLine.setData(data);
  }





  /** Body color for a volume-like value vs its average ('relvol'): below average → grey + transparent (squared), average →
   * opaque medium orange, CANDLE_RELVOL_FULL× → full volume orange; black
   * only for a genuine zero. */
  _volumeRampBody(vol, avg) {
    const ratio = vol / avg;
    let body;
    if (!(vol > 0)) body = 'rgb(0,0,0)';
    else if (ratio < 1) {
      // Below average: toward grey AND transparent. Squared — typical bars
      // sit at 0.6-1×, so a linear fade barely moves them.
      const q = ratio * ratio;
      const rgb = RGB_CANDLE_VOL_GREY.map((g, k) => Math.round(g + (RGB_CANDLE_VOL_AVG[k] - g) * q));
      body = `rgba(${rgb.join(',')},${(CANDLE_VOL_ALPHA_MIN + (1 - CANDLE_VOL_ALPHA_MIN) * q).toFixed(3)})`;
    } else {
      body = lerpRgb(RGB_CANDLE_VOL_AVG, RGB_CANDLE_VOLUME, Math.min(1, (ratio - 1) / (CANDLE_RELVOL_FULL - 1)));
    }
    return { fill: body, edge: body };
  }

  /** aVWAP fan from the candle under x to the current bar, all growing to "now" — kind 'sig' (Alt+., significance-weighted) or 'rank' (Ctrl+., ranked by crossed volume / wicks). See avwap_replay.js FAN_*. */
  createFanAtX(x, kind = 'sig') {
    if (!this._engine) return null;
    const barIdx = this.barIndexAtX(x);
    if (barIdx == null) return null;
    const r = this._engine.createManualFan(barIdx, this._curN, null, kind);
    this._refreshCandleTint();
    return r;
  }

  /** ',' then the fan key — the same fan across [startIdx, candle under x], each line stopping at the range's end. */
  createRangedFanAtX(startIdx, x, kind = 'sig') {
    if (!this._engine) return null;
    const barIdx = this.barIndexAtX(x);
    if (barIdx == null) return null;
    const lo = Math.min(startIdx, barIdx), hi = Math.max(startIdx, barIdx);
    const r = this._engine.createManualFan(lo, hi, hi, kind);
    this._refreshCandleTint();
    return r;
  }

  /** A repeat Alt+. / Ctrl+. over a fan's first anchor (or a ranged fan's end) cycles its coloring instead of making another fan. Returns true if one was cycled. */
  cycleFanAtX(x, kind) {
    if (!this._engine) return false;
    const barIdx = this.barIndexAtX(x);
    const r = barIdx != null && this._engine.cycleFanAt(barIdx, kind);
    if (r) this._refreshCandleTint();
    return r;
  }

  /** Download the chart as a PNG (lightweight-charts takeScreenshot: every
   * pane with its series and primitives, without the crosshair). */
  saveScreenshot(filename) {
    if (!this._chart) return;
    this._chart.takeScreenshot().toBlob(blob => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      // Browsers don't tell a page where the file went, only that it was handed
      // to the downloads, so the message names the file and the usual place.
      this._toast(`Screenshot saved: ${filename} — in your browser's Downloads folder`);
    }, 'image/png');
  }

  /** A brief message over the top of the chart, fading out after a few seconds. */
  _toast(msg) {
    this._toastEl?.remove();
    clearTimeout(this._toastTimer);
    const el = this._toastEl = document.createElement('div');
    el.className = 'chart-toast';
    el.textContent = msg;
    this._container.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    this._toastTimer = setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 400);
    }, 3000);
  }

  /** Show/hide the volume pane. */
  setVolumeVisible(visible) {
    this.setPaneVisible(VOLUME_PANE_ID, visible);
  }

  /** Live price/percent-change measurement box from (x0,y0) to (x1,y1), in #chart-local pixel coords. */
  updateMeasure(x0, y0, x1, y1) {
    if (!this._candles) return;
    const p0 = this._candles.coordinateToPrice(y0);
    const p1 = this._candles.coordinateToPrice(y1);
    if (p0 == null || p1 == null) return;

    if (!this._measureEl) {
      this._measureEl = document.createElement('div');
      this._measureEl.className = 'chart-measure-box';
      this._measureLabelEl = document.createElement('div');
      this._measureLabelEl.className = 'chart-measure-label';
      this._measureStartEl = document.createElement('span');
      this._measureStartEl.className = 'chart-measure-start';
      this._measureDeltaEl = document.createElement('span');
      this._measureDeltaEl.className = 'chart-measure-delta';
      this._measureLabelEl.append(this._measureStartEl, this._measureDeltaEl);
      this._measureEl.appendChild(this._measureLabelEl);
      this._container.appendChild(this._measureEl);
    }

    const up = p1 >= p0;
    this._measureEl.style.left   = `${Math.min(x0, x1)}px`;
    this._measureEl.style.top    = `${Math.min(y0, y1)}px`;
    this._measureEl.style.width  = `${Math.abs(x1 - x0)}px`;
    this._measureEl.style.height = `${Math.abs(y1 - y0)}px`;
    this._measureEl.classList.toggle('up',   up);
    this._measureEl.classList.toggle('down', !up);

    const dollar = p1 - p0;
    const pct    = p0 !== 0 ? (dollar / p0) * 100 : 0;
    this._measureStartEl.textContent = `${p0.toFixed(2)}  `;
    this._measureDeltaEl.textContent =
      `${dollar >= 0 ? '+' : '-'}${Math.abs(dollar).toFixed(2)}  (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`;

    // Live price marker moves onto the price axis itself (via a native price line)
    // instead of floating over the candles — the axis label shows the exact price
    // at that level; $ and % both stay on the floating label above.
    const color = up ? C_UP : C_DOWN;
    if (!this._measureCurrentLine) {
      this._measureCurrentLine = this._candles.createPriceLine({
        price: p1, color, lineWidth: 2, lineStyle: LightweightCharts.LineStyle.Dashed,
        axisLabelVisible: true, title: '',
      });
    } else {
      this._measureCurrentLine.applyOptions({ price: p1, color });
    }
  }

  clearMeasure() {
    if (this._measureEl) {
      this._measureEl.remove();
      this._measureEl = null; this._measureLabelEl = null;
      this._measureStartEl = null; this._measureDeltaEl = null;
    }
    if (this._candles && this._measureCurrentLine) {
      try { this._candles.removePriceLine(this._measureCurrentLine); } catch (_) {}
    }
    this._measureCurrentLine = null;
  }

  getVisibleRange() {
    if (!this._chart) return null;
    return this._chart.timeScale().getVisibleRange();
  }

  setVisibleRange(from, to) {
    if (!this._chart) return;
    try { this._chart.timeScale().setVisibleRange({ from, to }); } catch (_) {}
  }

  // ── Per-indicator show/hide (data stays loaded; only rendering changes) ──

  // ── Oscillator panes ──────────────────────────────────────────────────

  /** (Re)create every visible oscillator pane, in the server's order, below
   * the price pane. Pane i+1 for the i-th visible one — lightweight-charts
   * removes a pane by itself once its last series is gone, so hiding a pane
   * is just _destroyPanes + rebuild without it. */
  _buildPanes() {
    this._destroyPanes();
    const visible = this._paneDefs.filter(p => !this._paneHidden.has(p.id));
    visible.forEach((pane, i) => {
      const paneIndex = i + 1;
      pane.series.forEach((s, j) => {
        const common = { priceLineVisible: false, crosshairMarkerVisible: false,
                         priceFormat: PANE_PRICE_FORMAT,
                         // only the pane's main series shows its current value on the
                         // axis — its first line, or its histogram if it has no line (volume)
                         lastValueVisible: j === Math.max(0, pane.series.findIndex(x => x.kind === 'line')) };
        const series = s.kind === 'histogram'
          ? this._chart.addSeries(LightweightCharts.HistogramSeries,
              { ...common, ...(s.color ? { color: s.color } : { lastValueVisible: false }) }, paneIndex)
          : this._chart.addSeries(LightweightCharts.LineSeries, { ...common, color: paneColor(s.color), lineWidth: s.width }, paneIndex);
        this._paneSeries[s.col] = series;
        if (this._curN >= 0) series.setData(this._paneData[s.col].slice(0, this._curN + 1));
      });
      // Reference levels (RSI 30/50/70, MACD 0, ...) on the pane's first line.
      const anchor = this._paneSeries[(pane.series.find(x => x.kind === 'line') || pane.series[0]).col];
      // Headroom above the lines for the top-left label (Stochastic, RSI etc.
      // regularly touch their pane's top), a little below too.
      anchor.priceScale().applyOptions({ scaleMargins: pane.margins || { top: 0.2, bottom: 0.08 } });
      for (const price of pane.refs) {
        anchor.createPriceLine({ price, color: pane.ref_color, lineWidth: 1,
          lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: false });
      }
      for (const [targetCol, lines] of Object.entries(this._paneDivLines[pane.id] || {})) {
        const prim = new DivLinesPrimitive(lines);
        this._paneSeries[targetCol].attachPrimitive(prim);
        prim.setRevealed(this._curN);
        this._paneDivPrims.push({ series: this._paneSeries[targetCol], prim });
      }
    });
    if (this._maxPaneId && !visible.some(p => p.id === this._maxPaneId)) {
      this._maxPaneId = null;          // the maximized pane was hidden
      try { navigator.keyboard?.unlock?.(); } catch (_) {}
    }
    this._visiblePanes = visible;
    this._applyPaneStretch();
    this._buildPaneOverlays();
  }

  /** Heights: normally price max(3, 1.5 × panes) : each pane 1; with a pane
   * maximized, that pane takes everything and the rest collapse. */
  _applyPaneStretch() {
    const chartPanes = this._chart.panes();
    const maxIdx = this._maxPaneId ? (this._visiblePanes || []).findIndex(p => p.id === this._maxPaneId) + 1 : 0;
    if (maxIdx > 0) {
      chartPanes.forEach((p, i) => p.setStretchFactor(i === maxIdx ? 1 : COLLAPSED_PANE_STRETCH));
    } else {
      const nOsc = chartPanes.length - 1;
      if (chartPanes.length) chartPanes[0].setStretchFactor(Math.max(PRICE_PANE_MIN_STRETCH, PRICE_PANE_PER_OSC * nOsc));
      for (let i = 1; i < chartPanes.length; i++) chartPanes[i].setStretchFactor(this._visiblePanes?.[i - 1]?.stretch ?? OSC_PANE_STRETCH);
    }
    this._applyCollapsedVisibility(maxIdx);
  }

  /** Collapsed panes still get a couple of pixels from lightweight-charts,
   * enough to show a smear of squashed candles/lines. While a pane is
   * maximized, make the collapsed panes' rows (price scale included) and the
   * pane separators invisible — visibility, not display, so the chart's own
   * layout is untouched — and clear it all again on restore. Rows may not
   * exist until the chart lays out, so retried on the next frame. */
  _applyCollapsedVisibility(maxIdx, attempt = 0) {
    const chartPanes = this._chart.panes();
    const rows = chartPanes.map(p => p.getHTMLElement());
    if (rows.some(r => !r) && attempt < 5) {
      requestAnimationFrame(() => this._applyCollapsedVisibility(maxIdx, attempt + 1));
      return;
    }
    rows.forEach((row, i) => { if (row) row.style.visibility = (maxIdx > 0 && i !== maxIdx) ? 'hidden' : ''; });
    const table = rows.find(Boolean)?.closest('table');
    for (const row of table?.rows || []) {
      if (row.cells.length === 1) row.style.visibility = maxIdx > 0 ? 'hidden' : '';   // pane separators
    }
  }

  /** Each oscillator pane's top-left overlay: its name + settings in quiet
   * grey, and a maximize toggle right next to it. HTML (not canvas) so the
   * button is clickable; placed inside the pane's own cell, which
   * lightweight-charts positions relatively, so it moves/resizes with it.
   * The pane's element may not exist until the chart lays out — retried on
   * the next frame. */
  _buildPaneOverlays(attempt = 0) {
    for (const el of this._paneOverlays || []) el.remove();
    this._paneOverlays = [];
    const chartPanes = this._chart.panes();
    (this._visiblePanes || []).forEach((pane, i) => {
      // While a pane is maximized the others are collapsed to ~0 height —
      // their overlays would just pile up over the time axis.
      if (this._maxPaneId && this._maxPaneId !== pane.id) return;
      const rowOrCell = chartPanes[i + 1]?.getHTMLElement();
      if (!rowOrCell) {
        if (attempt < 5) requestAnimationFrame(() => this._buildPaneOverlays(attempt + 1));
        return;
      }
      const cell = rowOrCell.tagName === 'TR' ? rowOrCell.cells[1] : rowOrCell;
      const maxed = this._maxPaneId === pane.id;
      const el = document.createElement('div');
      el.className = 'pane-overlay';
      el.innerHTML = `<span class="pane-overlay-label"></span>
        <button type="button" class="pane-max-btn${maxed ? ' active' : ''}"
                title="${maxed ? 'Restore pane (Esc)' : 'Maximize pane'}">${maxed ? '&#x2921;' : '&#x2922;'}</button>`;
      el.querySelector('.pane-overlay-label').textContent = pane.label || pane.key;
      const btn = el.querySelector('button');
      btn.addEventListener('mousedown', e => e.stopPropagation());   // keep the chart from starting a drag
      btn.addEventListener('click', e => { e.stopPropagation(); btn.blur(); this.togglePaneMaximized(pane.id); });
      cell.appendChild(el);
      this._paneOverlays.push(el);

      // × at the top-right closes (hides) the pane — routed through
      // onPaneClose (replay.js) so it goes through the same show/hide-panel
      // state as unticking it there, and comes back by re-ticking it.
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'pane-close-btn';
      close.title = 'Close pane (re-enable it in the show/hide indicators panel)';
      close.innerHTML = '&#x2715;';
      close.addEventListener('mousedown', e => e.stopPropagation());
      close.addEventListener('click', e => {
        e.stopPropagation();
        if (this.onPaneClose) this.onPaneClose(pane.id); else this.setPaneVisible(pane.id, false);
      });
      cell.appendChild(close);
      this._paneOverlays.push(close);
    });
  }

  /** Maximize one oscillator pane to the whole chart area, or restore it.
   * In the app's fullscreen mode, Esc is held by Chrome's Keyboard Lock while
   * a pane is maximized, so its first press restores the pane instead of
   * leaving fullscreen (holding Esc still exits; browsers without Keyboard
   * Lock exit fullscreen as usual). */
  togglePaneMaximized(id) {
    this._maxPaneId = this._maxPaneId === id ? null : id;
    this._applyPaneStretch();
    this._buildPaneOverlays();
    try {
      if (this._maxPaneId && document.fullscreenElement) navigator.keyboard?.lock?.(['Escape']).catch(() => {});
      else navigator.keyboard?.unlock?.();
    } catch (_) {}
  }

  /** Esc handling: restore a maximized pane. True if there was one. */
  restoreMaximizedPane() {
    if (!this._maxPaneId) return false;
    this.togglePaneMaximized(this._maxPaneId);
    return true;
  }

  _destroyPanes() {
    for (const el of this._paneOverlays || []) el.remove();
    this._paneOverlays = [];
    for (const { series, prim } of this._paneDivPrims || []) {
      try { series.detachPrimitive(prim); } catch (_) {}
    }
    this._paneDivPrims = [];
    for (const s of Object.values(this._paneSeries)) {
      try { this._chart.removeSeries(s); } catch (_) {}
    }
    this._paneSeries = {};
  }

  /** Show/hide one oscillator pane by its id ('oscillators:RSI', 'divergence:MACD', ...). */
  setPaneVisible(id, visible) {
    if (visible) this._paneHidden.delete(id); else this._paneHidden.add(id);
    this._buildPanes();
  }

  setIndicatorVisible(cols, visible) {
    // An oscillator pane's columns → show/hide the whole pane (removed and
    // rebuilt, so hidden panes give their height back to the others).
    const pane = this._paneDefs.find(p => p.series.length === cols.length && p.series.every(s => cols.includes(s.col)));
    if (pane) { this.setPaneVisible(pane.id, visible); return; }
    let touchedTint = false;
    const engineKinds = new Set();
    for (const col of cols) {
      if (col === 'color' || col === 'Fill_Color') {
        this._tintEnabled = visible;
        touchedTint = true;
      } else if (col.startsWith('aVWAP_max_')) {
        engineKinds.add('avwap_max');
      } else if (col.startsWith('aVWAP_min_')) {
        engineKinds.add('avwap_min');
      } else {
        const s = this._lines[col];
        if (s) s.applyOptions({ visible });
      }
    }
    // Generic anchor-pool kinds (e.g. aVWAP_minmax) live in the dynamic engine,
    // not this._lines — same reveal-once-built lifecycle, just a different pool.
    for (const key of engineKinds) {
      if (this._engine) this._engine.setKindVisible(key, visible);
    }
    // Candle coloring isn't a series — it's baked into candle data on reveal —
    // so flipping the flag needs a re-reveal to actually take effect on screen.
    if (touchedTint && this._curN >= 0) this.reveal(this._curN);
  }

  setCandlesVisible(visible) {
    if (this._candles) this._candles.applyOptions({ visible });
  }

  /** Show/hide one segment type ('fvg'/'ob'/'bos'/'liq'/'gap' — see _buildSegments).
   * Safe to call before segments exist yet; replay.js re-applies after loadEvents(). */
  setSegmentVisible(type, visible) {
    const series = this._segSeries[type];
    if (!series) return;
    for (const s of series) s.applyOptions({ visible });
  }

  destroy() {
    this._divMarkers    = [];
    this._divShowLabels = true;
    this._destroyDivLines();
    this._destroyPoc();
    this._destroySegments();
    this._destroyPanes();
    this._paneDefs = [];
    if (this._maxPaneId) { this._maxPaneId = null; try { navigator.keyboard?.unlock?.(); } catch (_) {} }
    this.clearMeasure();
    if (this._engine)  { this._engine.destroy(); this._engine = null; }
    if (this._stLine)  { try { this._chart.removeSeries(this._stLine); } catch (_) {} this._stLine = null; }
    if (this._chart)  { this._chart.remove(); this._chart = null; this._candles = null; this._timeKeeper = null; }
    this._lines = {};
    this._bars  = [];
    this._N     = 0;
    this._curN  = -1;
  }

  get total() { return this._N; }
}
