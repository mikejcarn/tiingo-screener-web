/**
 * volume_profile_series.js — custom lightweight-charts series that draws a
 * volume-at-price histogram as horizontal bars anchored at a peak/valley,
 * extending rightward from the anchor bar — the classic volume-profile look,
 * distinct from every other zone type in this app (which are all filled
 * rectangles/lines spanning a time range, not a sideways bar chart).
 *
 * Two data points per profile — { time, lo, bs, bins, dir, fillOpacity, poc,
 * lvnPoc, vah, val, hvn, lvn, showHistogram, directionalColor, barStyle,
 * heatmapEmphasis, heatmapOpacity, heatmapContrast, heatmapLocality,
 * nodeWindow, histogramGrayscale, wickUpper, wickLower, wickRgb, wickAlpha, diffBins, diffPosRgb,
 * diffNegRgb, diffColors, diffAlpha, diffNegAlpha, diffAlphas, pocRgb (overrides the POC line's color),
 * vaHide / pocBand / pocBandRgb / pocBandAlpha (heatmap style: drop the bands outside vah/val instead of
 * dimming them, no VAH/VAL lines; the band holding price pocBand in pocBandRgb at pocBandAlpha),
 * dualHideLvn (dual heatmap: the indigo, below-midpoint side not drawn), dualRgb ([above, below]
 * the midpoint: other colors for the dual histogram's two sides) and dualLvnAlpha (the below side's
 * opacity factor) } at the
 * anchor's start and end bar, same
 * start/end convention as the other zone series.
 * lo/bs are the histogram's price origin and bin size, bins the per-bin
 * volume totals, poc/vah/val the Point of Control and Value Area bounds,
 * lvnPoc an optional second, LVN-colored POC drawn alongside poc,
 * dualHistogram (bars style) draws the HVN and LVN histograms together,
 * hvn/lvn arrays of [lo, hi] High/Low Volume Node price ranges (see
 * volume_profile.py for how all of these are computed). wickUpper /
 * wickLower (per-bin wick weight, the in-chart profile's wick map mode) draw
 * one bar per level.
 */

const RGB_BULL    = '38,166,154';
const RGB_BEAR    = '239,83,80';
// Default (non-directional) profile color — a profile's own shape, not its
// anchor's bull/bear direction, is usually the point of looking at it.
// Exported so other callers (e.g. avwap_replay.js's manual Ctrl+. pairing)
// can match their own line color to it rather than hardcoding a lookalike.
export const RGB_DEFAULT = '255,127,0';
// Low-volume counterpart to RGB_DEFAULT — indigo, the cool opposite of the
// orange "busy" hue. Color tracks which end of the volume distribution a
// mark describes, not the profile's mode: an 'lvn'-emphasis profile (its
// histogram, LVN-POC and VA lines) wears it, and so do LVN zones on any
// profile. Shifted violet off a plain periwinkle on purpose — validated via
// the dataviz skill's validate_palette.js against the SMA blue (normal ΔE
// 18.2, deutan 9.8), the price-maxima purple (17.3, protan 10.8) and
// orange/teal/red (all >20), and >=3:1 contrast on both chart surfaces
// (#000 dark, #f8f3eb light), so one value serves both themes.
export const RGB_LVN_DEFAULT = '116,72,255';
// Bars extend at most this fraction of the anchor-to-end pixel span, so a
// profile never visually swallows the whole time range it covers — the
// classic volume-profile convention of a narrow sidebar-style histogram.
const MAX_WIDTH_FRACTION = 0.3;
// Bins outside the value area (VAL-VAH) are dimmed to this fraction of the
// normal bar opacity, so the value area reads as the "core" of the profile.
const VA_DIM_FACTOR = 0.45;
// Histogram's neutral fill when histogramGrayscale is on (bars or heatmap
// style, either one) — width/opacity still encode volume, only the hue is
// dropped. POC/Value Area lines keep the profile's real color regardless.
const RGB_GRAYSCALE = '200,200,200';
// HVN/LVN nodes use fixed, direction-independent colors — they describe the
// profile's own shape, not its bull/bear anchor — plain fills, no border,
// distinguished from each other by color alone. Amber/indigo, the same
// high-/low-volume hue families as RGB_DEFAULT/RGB_LVN_DEFAULT.
const RGB_HVN = '255,196,0';
const RGB_LVN = RGB_LVN_DEFAULT;

// For heatmapLocality > 0 — each bin's min/max over a centered window of its
// own neighbors (same window peaks_valleys-style node detection uses), so a
// bin's intensity can be judged against its local surroundings instead of
// only the profile's single global peak. Window shrinks gracefully at the
// array edges rather than going undefined, since every bin needs a usable
// local reference for a continuous gradient (unlike the discrete HVN/LVN
// detector, which deliberately excludes edges it can't fully window).
function _localMinMax(bins, window) {
  const n = bins.length;
  const w = Math.max(0, window | 0);
  const localMin = new Array(n);
  const localMax = new Array(n);
  for (let i = 0; i < n; i++) {
    let mn = Infinity, mx = -Infinity;
    for (let j = Math.max(0, i - w); j <= Math.min(n - 1, i + w); j++) {
      if (bins[j] < mn) mn = bins[j];
      if (bins[j] > mx) mx = bins[j];
    }
    localMin[i] = mn;
    localMax[i] = mx;
  }
  return { localMin, localMax };
}

/**
 * The heatmap style's fills for one profile payload (the data point's
 * fields, as above), as [{ i (bin), rgb, a (opacity) }] in draw order —
 * the histogram's bands (plain or dual), then the wick map's, then the
 * rejection / liquidity bands. The renderer draws these across the span;
 * the aVWAP tool's developing view draws them per bar (avwap_replay.js).
 */
export function heatmapCells(d) {
  const cells = [];
  const {
    lo, bs, bins, poc, vah, val, showHistogram, dualHistogram, heatmapEmphasis, heatmapOpacity,
    heatmapContrast, heatmapLocality, nodeWindow, histogramGrayscale, directionalColor, dir,
    wickUpper, wickLower, wickRgb, diffBins, diffPosRgb, diffNegRgb, diffColors, diffAlpha,
    diffNegAlpha, diffAlphas, vaHide, pocBand, pocBandRgb, pocBandAlpha, dualHideLvn, dualRgb, dualLvnAlpha,
  } = d;
  if (lo == null || bs == null || !bins || !bins.length) return cells;
  const maxBin = Math.max(...bins);
  if (maxBin <= 0) return cells;
  const heatCeiling = heatmapOpacity ?? 0.85;
  const lvnEmphasis = heatmapEmphasis === 'lvn';
  const rgb = directionalColor ? (dir === 'bull' ? RGB_BULL : RGB_BEAR)
    : lvnEmphasis ? RGB_LVN_DEFAULT : RGB_DEFAULT;
  const histRgb = histogramGrayscale ? RGB_GRAYSCALE : rgb;
  const hasValueArea = val != null && vah != null;
  if (showHistogram ?? true) {
    const gamma = heatmapContrast ?? 2.0;
    const locality = Math.min(1, Math.max(0, heatmapLocality ?? 0));
    const { localMin, localMax } = locality > 0 ? _localMinMax(bins, nodeWindow ?? 2) : { localMin: null, localMax: null };
    const intensityOf = (v, i, lvnMode = lvnEmphasis) => {
      let hvnShare = v / maxBin;
      if (locality > 0) {
        const lMin = localMin[i], lMax = localMax[i];
        const localShare = lMax > lMin ? (v - lMin) / (lMax - lMin) : hvnShare;
        hvnShare = (1 - locality) * hvnShare + locality * localShare;
      }
      return Math.pow(lvnMode ? 1 - hvnShare : hvnShare, gamma);
    };
    const vaFactorOf = inVA => (lvnEmphasis || inVA) ? 1 : VA_DIM_FACTOR;
    const pocI = pocBand != null && pocBandRgb ? Math.floor((pocBand - lo) / bs) : -1;
    for (let i = 0; i < bins.length; i++) {
      const v = bins[i];
      if (dualHistogram) {
        // Diverging: orange above half the POC's volume, indigo below.
        const t = intensityOf(v, i, false);
        if (dualHideLvn && t < 0.5) continue;
        const c = t >= 0.5 ? (dualRgb?.[0] ?? (histogramGrayscale ? RGB_GRAYSCALE : RGB_DEFAULT)) : (dualRgb?.[1] ?? RGB_LVN_DEFAULT);
        cells.push({ i, rgb: c, a: Math.abs(t - 0.5) * 2 * heatCeiling * (t < 0.5 ? (dualLvnAlpha ?? 1) : 1) });
        continue;
      }
      if (v <= 0 && !lvnEmphasis) continue;
      const priceLo = lo + i * bs, inVA = !hasValueArea || (priceLo + bs > val && priceLo < vah);
      // vaHide: bands outside the value area dropped instead of dimmed.
      if (vaHide && !inVA) continue;
      if (i === pocI) cells.push({ i, rgb: pocBandRgb, a: pocBandAlpha ?? heatCeiling });
      else cells.push({ i, rgb: histRgb, a: intensityOf(v, i) * heatCeiling * (vaHide ? 1 : vaFactorOf(inVA)) });
    }
  }
  // Wick map: all wick weight per level, as opacity.
  if (wickUpper && wickLower) {
    let wMax = 0;
    for (let i = 0; i < bins.length; i++) wMax = Math.max(wMax, wickUpper[i] + wickLower[i]);
    const wRgb = wickRgb ?? RGB_GRAYSCALE;
    if (wMax > 0) for (let i = 0; i < bins.length; i++) {
      const w = wickUpper[i] + wickLower[i];
      if (w > 0) cells.push({ i, rgb: wRgb, a: w / wMax * heatCeiling });
    }
  }
  // Rejection vs acceptance / liquidity: |value| as opacity.
  if (diffBins) {
    let dMax = 0;
    for (const x of diffBins) dMax = Math.max(dMax, Math.abs(x));
    const a = diffAlpha ?? 0.45, aNeg = diffNegAlpha ?? a;
    if (dMax > 0) for (let i = 0; i < diffBins.length; i++) {
      const x = diffBins[i], own = diffColors?.[i];
      if (!x || !(own || (x > 0 ? diffPosRgb : diffNegRgb))) continue;
      const k = diffAlphas?.[i] != null ? diffAlphas[i] / a : !own && x < 0 ? aNeg / a : 1;
      cells.push({ i, rgb: own || (x > 0 ? diffPosRgb : diffNegRgb), a: Math.abs(x) / dMax * heatCeiling * k });
    }
  }
  return cells;
}

export class VolumeProfileRenderer {
  constructor() {
    this._data = null;
  }

  draw(target, priceConverter) {
    target.useBitmapCoordinateSpace(scope => this._drawImpl(scope, priceConverter));
  }

  update(data) {
    this._data = data;
  }

  _drawImpl(scope, priceToCoordinate) {
    const data = this._data;
    if (!data || data.bars.length < 2 || !data.visibleRange) return;

    const { context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr } = scope;
    const first = data.bars[0];
    const last  = data.bars[data.bars.length - 1];
    const {
      lo, bs, bins, dir, fillOpacity, poc, lvnPoc, vah, val, hvn, lvn,
      showHistogram, dualHistogram, directionalColor, barStyle,
      heatmapEmphasis, heatmapOpacity, heatmapContrast, heatmapLocality, nodeWindow,
      histogramGrayscale, wickUpper, wickLower, wickRgb, wickAlpha,
      diffBins, diffPosRgb, diffNegRgb, diffColors, diffAlpha, diffNegAlpha, diffAlphas, pocRgb,
      vaHide, pocBand, pocBandRgb, pocBandAlpha, dualHideLvn, dualRgb, dualLvnAlpha,
    } = first.originalData;
    if (lo == null || bs == null || !bins || !bins.length) return;

    // An end point past the right edge (its bar not in view, often the
    // newest bar right at the edge) has no x (NaN) — the profile runs on to
    // the canvas edge instead of vanishing.
    if (!Number.isFinite(first.x)) return;
    const x0 = Math.round(first.x * hr);
    const x1 = Number.isFinite(last.x) ? Math.round(last.x * hr) : scope.bitmapSize.width;
    if (x1 <= x0) return;

    const maxBin = Math.max(...bins);
    if (maxBin <= 0) return;

    const maxWidth = (x1 - x0) * MAX_WIDTH_FRACTION;
    const lvnEmphasis = heatmapEmphasis === 'lvn';
    const rgb = directionalColor ? (dir === 'bull' ? RGB_BULL : RGB_BEAR)
      : lvnEmphasis ? RGB_LVN_DEFAULT : RGB_DEFAULT;
    // Histogram-only color — POC/Value Area lines below keep using rgb
    // itself, unaffected by histogramGrayscale.
    const histRgb = histogramGrayscale ? RGB_GRAYSCALE : rgb;
    const baseOpacity = fillOpacity ?? 0.4;
    const hasValueArea = val != null && vah != null;

    // Shared per-bin geometry — 'bars' and 'heatmap' both need each bin's
    // vertical pixel span and whether it falls inside the value area, they
    // just encode the bin's volume differently (width vs. opacity) below.
    // includeZero: LVN emphasis needs zero-volume bins too, in either style
    // (an untraded gap is its strongest signal) — 'hvn' emphasis skips them,
    // since a zero-volume bin is invisible under that encoding anyway.
    const forEachBin = (cb, includeZero = false) => {
      for (let i = 0; i < bins.length; i++) {
        if (bins[i] <= 0 && !includeZero) continue;
        const priceLo = lo + i * bs;
        const priceHi = priceLo + bs;
        const yLo = priceToCoordinate(priceLo);
        const yHi = priceToCoordinate(priceHi);
        if (yLo == null || yHi == null) continue;
        const top    = Math.min(yLo, yHi) * vr;
        const bottom = Math.max(yLo, yHi) * vr;
        const inVA   = !hasValueArea || (priceHi > val && priceLo < vah);
        cb(bins[i], top, bottom, inVA, i);
      }
    };

    // Heatmap style: every fill from heatmapCells, across the full span.
    if (barStyle === 'heatmap') {
      for (const { i, rgb: c, a } of heatmapCells(first.originalData)) {
        const yLo = priceToCoordinate(lo + i * bs), yHi = priceToCoordinate(lo + (i + 1) * bs);
        if (yLo == null || yHi == null) continue;
        const top = Math.min(yLo, yHi) * vr, bottom = Math.max(yLo, yHi) * vr;
        ctx.fillStyle = `rgba(${c},${a})`;
        ctx.fillRect(x0, top, x1 - x0, Math.max(bottom - top, vr));
      }
    }

    if ((showHistogram ?? true) && barStyle !== 'heatmap') {
      // Emphasis/contrast/locality shape both styles — 'heatmap' maps the
      // resulting intensity to opacity, 'bars' maps it to width. Same
      // per-bin number either way, so an 'lvn' bars profile and an 'lvn'
      // heatmap highlight exactly the same levels.
      // heatmapContrast is the curve's exponent: >1 (the default)
      // suppresses bins further from the emphasized extreme faster than
      // ones near it, so distinct levels stand out against a fainter
      // background; <1 does the opposite, boosting distant bins at the cost
      // of that distinctness.
      const gamma       = heatmapContrast ?? 2.0;
      // 0 = judge every bin purely against the profile's one global peak;
      // 1 = judge each bin purely against the min/max of its own local
      // neighborhood instead, so a modest local hump can stand out even if
      // it's unremarkable on the global scale, and 'hvn'/'lvn' emphasis
      // stop being structurally lopsided (a global single-peak reference
      // makes 'hvn' a sparse spike and 'lvn' a dense wall — nearly every
      // bin is far from one peak — at the same contrast setting; a local
      // min-max range is always a fair 0-1 span on both ends). Values
      // between blend the two.
      const locality = Math.min(1, Math.max(0, heatmapLocality ?? 0));
      const { localMin, localMax } = locality > 0
        ? _localMinMax(bins, nodeWindow ?? 2)
        : { localMin: null, localMax: null };
      const intensityOf = (v, i, lvnMode = lvnEmphasis) => {
        let hvnShare = v / maxBin;
        if (locality > 0) {
          const lMin = localMin[i], lMax = localMax[i];
          const localShare = lMax > lMin ? (v - lMin) / (lMax - lMin) : hvnShare;
          hvnShare = (1 - locality) * hvnShare + locality * localShare;
        }
        // 'hvn' (default): share of the emphasized peak — highest bins
        // strongest. 'lvn': inverted — share of peak EMPTINESS, so the
        // thinnest/untraded bins are strongest instead, and busy bins fade.
        const share = lvnMode ? 1 - hvnShare : hvnShare;
        return Math.pow(share, gamma);
      };
      // Value-area dimming is skipped in 'lvn' emphasis: VAH/VAL marks the
      // high-volume core, and LVNs live outside it by definition, so
      // dimming there would fight the whole point of this mode.
      const vaFactorOf = inVA => (lvnEmphasis || inVA) ? 1 : VA_DIM_FACTOR;

      if (dualHistogram) {
        // HVN and LVN together as one diverging histogram. Overlaying both
        // from the anchor is mirror-symmetric about half the max width (LVN
        // width = max minus HVN width at locality 0 / contrast 1), so the
        // left half is always the blended overlap and carries no
        // information. This draws only the right half — the part of each
        // histogram that reaches past the midpoint — stretched back to full
        // width from the anchor: an orange bar where a level's volume is
        // above half the POC's, an indigo bar where it's below, its length
        // how far past the midpoint. No VA dimming, same as LVN emphasis.
        // Zero-volume bins included (full-length indigo).
        // dualRgb / dualLvnAlpha (optional): other colors for the two sides.
        const hvnFill = `rgba(${dualRgb?.[0] ?? (histogramGrayscale ? RGB_GRAYSCALE : RGB_DEFAULT)},${baseOpacity})`;
        const lvnFill = `rgba(${dualRgb?.[1] ?? RGB_LVN_DEFAULT},${baseOpacity * (dualLvnAlpha ?? 1)})`;
        forEachBin((v, top, bottom, inVA, i) => {
          const h  = Math.max(bottom - top, vr);
          const hx = Math.max(0, intensityOf(v, i, false) - 0.5) * 2 * maxWidth;
          const lx = Math.max(0, intensityOf(v, i, true)  - 0.5) * 2 * maxWidth;
          if (lx > 0 && !dualHideLvn) { ctx.fillStyle = lvnFill; ctx.fillRect(x0, top, lx, h); }   // dualHideLvn: the mounds only
          if (hx > 0) { ctx.fillStyle = hvnFill; ctx.fillRect(x0, top, hx, h); }
        }, true);
      } else {
        forEachBin((v, top, bottom, inVA, i) => {
          const width = intensityOf(v, i) * maxWidth;
          ctx.fillStyle = `rgba(${histRgb},${baseOpacity * vaFactorOf(inVA)})`;
          ctx.fillRect(x0, top, width, Math.max(bottom - top, vr));
        }, lvnEmphasis);
      }
    }

    // Wick map (the in-chart profile's wick mode): per level, one bar of
    // all its wick weight (upper + lower) in wickRgb from the anchor —
    // longest = maxWidth.
    if (wickUpper && wickLower && barStyle !== 'heatmap') {
      let wMax = 0;
      for (let i = 0; i < bins.length; i++) wMax = Math.max(wMax, wickUpper[i] + wickLower[i]);
      if (wMax > 0) {
        const wRgb = wickRgb ?? RGB_GRAYSCALE;
        ctx.fillStyle = `rgba(${wRgb},${wickAlpha ?? 0.6})`;
        for (let i = 0; i < bins.length; i++) {
          const u = wickUpper[i], d = wickLower[i];
          if (!(u + d > 0)) continue;
          const yLo = priceToCoordinate(lo + i * bs), yHi = priceToCoordinate(lo + (i + 1) * bs);
          if (yLo == null || yHi == null) continue;
          const top = Math.min(yLo, yHi) * vr, h = Math.max(Math.abs(yLo - yHi) * vr, vr);
          ctx.fillRect(x0, top, (u + d) / wMax * maxWidth, h);
        }
      }
    }

    // Rejection vs acceptance (the in-chart profile's difference mode): per
    // level, a signed value drawn from the anchor, longest |value| =
    // maxWidth — positive bars in diffPosRgb, negative in diffNegRgb; a side
    // without a color isn't drawn. diffColors (optional, per level) overrides
    // a level's color with its own rgb; diffNegAlpha (optional) gives the
    // negative bars their own opacity (scaled likewise in the heatmap);
    // diffAlphas (optional, per level) a level its own opacity.
    if (diffBins && barStyle !== 'heatmap') {
      let dMax = 0;
      for (const d of diffBins) dMax = Math.max(dMax, Math.abs(d));
      if (dMax > 0) {
        const a = diffAlpha ?? 0.45, aNeg = diffNegAlpha ?? a;
        const posFill = diffPosRgb ? `rgba(${diffPosRgb},${a})` : null, negFill = diffNegRgb ? `rgba(${diffNegRgb},${aNeg})` : null;
        for (let i = 0; i < diffBins.length; i++) {
          const d = diffBins[i], own = diffColors?.[i];
          if (!d || !(own || (d > 0 ? posFill : negFill))) continue;
          const yLo = priceToCoordinate(lo + i * bs), yHi = priceToCoordinate(lo + (i + 1) * bs);
          if (yLo == null || yHi == null) continue;
          const top = Math.min(yLo, yHi) * vr, h = Math.max(Math.abs(yLo - yHi) * vr, vr);
          if (diffAlphas?.[i] != null) ctx.fillStyle = `rgba(${own || (d > 0 ? diffPosRgb : diffNegRgb)},${diffAlphas[i]})`;
          else ctx.fillStyle = own ? `rgba(${own},${a})` : d > 0 ? posFill : negFill;
          ctx.fillRect(x0, top, Math.abs(d) / dMax * maxWidth, h);
        }
      }
    }

    // High/Low Volume Node zones — filled bands across the profile's full
    // anchor-to-end span (same "zone spans a time range" convention as the
    // OB/FVG/liquidity zone types elsewhere in the app), each the actual
    // bin-run width the node covers rather than a single point — so a wide
    // untraded LVN gap reads as a wide band, not a sliver. Fill only, no
    // border — the band's own top/bottom edge already marks its price
    // range, and a stroke's left/right edges would just retrace x0/x1,
    // which the bars/POC/VA lines already mark. HVN vs LVN read apart by
    // color alone. Drawn under the POC/value-area lines so those stay
    // crisp on top.
    const drawNodeZone = (zLo, zHi, rgb) => {
      const yLo = priceToCoordinate(zLo);
      const yHi = priceToCoordinate(zHi);
      if (yLo == null || yHi == null) return;
      const top    = Math.min(yLo, yHi) * vr;
      const bottom = Math.max(yLo, yHi) * vr;
      const height = Math.max(bottom - top, vr);
      ctx.fillStyle = `rgba(${rgb},0.22)`;
      ctx.fillRect(x0, top, x1 - x0, height);
    };
    if (lvn && lvn.length) {
      for (const [zLo, zHi] of lvn) drawNodeZone(zLo, zHi, RGB_LVN);
    }
    if (hvn && hvn.length) {
      for (const [zLo, zHi] of hvn) drawNodeZone(zLo, zHi, RGB_HVN);
    }

    // Value-area bounds (VAL/VAH) — thin dashed lines across the profile's
    // full anchor-to-end span, marking the band holding value_area_pct of
    // its volume.
    if (hasValueArea && !vaHide) {
      ctx.save();
      ctx.strokeStyle = `rgba(${rgb},0.55)`;
      ctx.lineWidth = Math.max(1, Math.round(vr));
      ctx.setLineDash([Math.round(4 * hr), Math.round(3 * hr)]);
      for (const price of [val, vah]) {
        const y = priceToCoordinate(price);
        if (y == null) continue;
        const yPix = Math.round(y * vr);
        ctx.beginPath();
        ctx.moveTo(x0, yPix);
        ctx.lineTo(x1, yPix);
        ctx.stroke();
      }
      ctx.restore();
    }

    // POC — the single highest-volume bin — drawn as a solid line across the
    // profile's full span so it reads as a level, not just the fattest bar.
    // lvnPoc (the in-chart profile's "both POCs" mode) adds the deepest-LVN
    // line beside it in the LVN hue, so the two read apart by color alone.
    const drawPocLine = (price, lineRgb) => {
      const y = priceToCoordinate(price);
      if (y == null) return;
      const yPix = Math.round(y * vr);
      ctx.save();
      ctx.strokeStyle = `rgba(${lineRgb},0.95)`;
      ctx.lineWidth = Math.max(2, Math.round(2 * vr));
      ctx.beginPath();
      ctx.moveTo(x0, yPix);
      ctx.lineTo(x1, yPix);
      ctx.stroke();
      ctx.restore();
    };
    if (poc != null) drawPocLine(poc, pocRgb ?? rgb);
    if (lvnPoc != null) drawPocLine(lvnPoc, RGB_LVN_DEFAULT);
  }
}

export class VolumeProfileSeries {
  constructor() {
    this._renderer = new VolumeProfileRenderer();
  }

  priceValueBuilder(plotRow) {
    const { lo, bs, bins } = plotRow;
    if (lo == null || bs == null || !bins) return [];
    return [lo, lo + bins.length * bs];
  }

  isWhitespace(data) {
    return data.lo === undefined || data.bs === undefined || !data.bins;
  }

  renderer() {
    return this._renderer;
  }

  update(data, options) {
    this._renderer.update(data, options);
  }

  defaultOptions() {
    return {};
  }
}
