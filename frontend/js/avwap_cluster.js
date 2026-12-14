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
 * Steps (chart.js toggleClusterAtX, the entry's step — 'members', 'dual',
 * then 'va'; a click on the members view's bands or histogram swaps it for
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
import { fanDensity, netRgb, drawAvwapFan, avwapAt, avwapKeyRgb } from './avwap_density.js';

const AVC_ZONE_FRAC  = 0.4;    // a zone: levels at or above this share of the densest…
const AVC_MIN_SHARE  = 0.05;   // …holding at least this share of all the aVWAPs
const AVC_PEAK_W     = 1.5;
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
      else this._drawOne(target, C, c.data);
    }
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
      for (let b = 0; b < P.dens.length; b++) {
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
      for (const z of zones) {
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
      for (let b = 0; b < P.dens.length; b++) {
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
      if (ya != null) {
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
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      for (let b = b0; b <= b1; b++) {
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
