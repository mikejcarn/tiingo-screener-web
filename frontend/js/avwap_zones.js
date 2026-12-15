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
 * Steps (chart.js toggleZoneMapAtX, the entry's step; press order: 'size'
 *  (opening on its ratio over-time map, then the difference map), 'tape'
 *  (clicks: direction, then 'persist'), 'confl'):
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
 *  'size'     size vs count, as of the current bar: the volume-weighted
 *             distribution (each aVWAP counted by the volume traded since its
 *             candle) minus the equal-weight one (each aVWAP once), both as
 *             shares — a one-sided histogram right of the current candle:
 *             gold where the heavy-volume aVWAPs bunch more than
 *             the count says (size), blue where many aVWAPs sit
 *             but carry little volume (count). Their two peaks as lines across
 *             the span: gold (by size) and blue (by count).
 *             Clicks on its histogram step its view: 'diff' (the above) →
 *             'both' (the two distributions themselves on one scale —
 *             magenta where they overlap, blue where count reaches
 *             further, gold where size does) → 'map' (over time: each
 *             candle's size − count as of it, a column each, gold / blue,
 *             with today's difference beside) → 'rmap' (the ratio below
 *             over time, the same way: gold heavier, blue lighter, stronger
 *             the further from 1× and a little the more crowded, today's
 *             ratio beside) → 'diff' → 'both' → 'ratio' (the imbalance
 *             alone: size share ÷ count share — how heavy the aVWAPs at each
 *             price are against the average, without how crowded the price
 *             is) → 'diff'.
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
import { fanDensity } from './avwap_density.js';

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
const ATR_N          = 14;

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
  hitTest(x, y) {
    for (const g of this._clickGeo ?? []) if (x >= g.x0 - 4 && x <= g.x1 + 4 && y >= g.y0 && y <= g.y1) return g.id;
    const G = this._tapeGeo;
    if (!G || !this._chart || !this._series) return null;
    const i = Math.round(this._chart.timeScale().coordinateToLogical(x) ?? NaN);
    if (!(i >= G.a && i <= G.top)) return null;
    const R = G.rows[i - G.a];
    if (!R) return null;
    const p = this._series.coordinateToPrice(y);
    return p != null && p >= R.lo + R.b0 * R.step && p <= R.lo + (R.b1 + 1) * R.step ? G.id : null;
  }

  /** A hover tooltip for the size step's histogram at chart-local (x, y):
   * what the view shows, and its reading at the level under the mouse —
   * or null if not over one. */
  tooltipAt(x, y) {
    const g = (this._clickGeo ?? []).find(g => g.size && x >= g.x0 - 4 && x <= g.x1 + 4 && y >= g.y0 && y <= g.y1);
    if (!g || !this._series) return null;
    const { D, view } = g.size, p = this._series.coordinateToPrice(y);
    const b = p == null ? -1 : Math.floor((p - D.lo) / D.step);
    const pct = v => `${(v * 100).toFixed(1)}%`;
    let here = '';
    if (b >= 0 && b < D.ce.length && (D.ce[b] > 0 || D.cv[b] > 0)) {
      const c = D.ce[b], v = D.cv[b];
      const share = `${pct(c)} of the aVWAPs, ${pct(v)} of the shares`;
      if (view === 'ratio' || view === 'rmap') {
        const r = c > 0 ? v / c : Infinity;
        here = `${p.toFixed(2)}: ${Number.isFinite(r) ? r.toFixed(2) + '×' : '—'} — ` +
          (r > 1 ? 'heavier than average (older money)' : r < 1 ? 'lighter than average (newer crowd)' : 'average') + ` · ${share}`;
      } else {
        const d = v - c;
        here = `${p.toFixed(2)}: ${d >= 0 ? '+' : '−'}${(Math.abs(d) * 100).toFixed(2)} pts — ` +
          (d > 0 ? 'more shares than aVWAPs (heavy)' : d < 0 ? 'more aVWAPs than shares (light)' : 'even') + ` · ${share}`;
      }
    }
    const what = {
      rmap: 'Ratio map — size ÷ count as of each candle: gold where the aVWAPs at a price were heavier than average, blue lighter.',
      map: 'Difference map — size − count as of each candle: gold where the shares bunched more than the aVWAPs, blue the reverse.',
      diff: 'Difference — size share − count share today: gold heavy money, blue the light crowd, weighted by how crowded.',
      both: 'Both shapes — count (every aVWAP once) and size (each aVWAP by the volume since its candle), on one scale: magenta where they overlap, blue where count reaches further (more aVWAPs than shares: a light crowd), gold where size does (more shares than aVWAPs: heavy money).',
      ratio: 'Imbalance — size ÷ count today: how heavy the aVWAPs at each price are against the average, regardless of crowding.',
    }[view] ?? '';
    // The both-shapes view waits longer (ZM_TIP_LONG_MS) — it's read by eye first.
    return { text: [what, here, 'Click to change view.'].filter(Boolean).join('\n'), ms: view === 'both' ? ZM_TIP_LONG_MS : null };
  }

  _draw(target) {
    this._tapeGeo = null;
    this._clickGeo = [];
    const e = this._cm._engine, list = this._cm._zoneMapList ?? [];
    if (!e || !this._chart || !this._series) return;
    for (const Z of list) {
      if (Z.step === 'tape') this._drawTape(target, e, Z);
      else if (Z.step === 'persist') this._drawPersist(target, e, Z);
      else if (Z.step === 'size') this._drawSize(target, e, Z);
      else if (Z.step === 'confl') this._drawConfl(target, e, Z);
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
    const key = `${kind}|${Z.a}|${Z.top}`;
    let s = this._snap.get(Z.id);
    if (!s || s.key !== key || s.engine !== e) this._snap.set(Z.id, s = { key, engine: e, data: make() });
    return s.data;
  }

  _drawSize(target, e, Z) {
    const D = this._snapFor(e, Z, 'size', () => {
      const Pe = fanDensity(e, Z.a, Z.top, true, false), Pv = fanDensity(e, Z.a, Z.top, false, false);
      if (!Pe || !Pv || !(Pe.sum > 0) || !(Pv.sum > 0)) return null;
      const ce = Pe.dens.map(x => x / Pe.sum), cv = Pv.dens.map(x => x / Pv.sum);   // each as shares
      const diff = cv.map((x, b) => x - ce[b]);
      let m = 0, mx = 0;
      for (let b = 0; b < diff.length; b++) { m = Math.max(m, Math.abs(diff[b])); mx = Math.max(mx, ce[b], cv[b]); }
      return { lo: Pe.lo, step: Pe.step, diff, m, ce, cv, mx, pe: Pe.peak, pv: Pv.peak };
    });
    if (!D || !(D.m > 0)) return;
    const ts = this._chart.timeScale(), yOf = p => this._series.priceToCoordinate(p);
    const x0 = Math.max(0, ts.logicalToCoordinate(Z.a) ?? 0), xr = ts.logicalToCoordinate(Z.top);
    if (xr == null) return;
    const xs = xr + ZM_HIST_GAP + ts.options().barSpacing;
    const W = Math.max(24, Math.min(ZM_HIST_W, ts.width() - xs - 40));
    // The difference / ratio histograms: one-sided from xs, the color alone
    // telling gold (heavier) from blue (lighter) — a level is only ever one.
    const view = Z.sizeView ?? 'rmap';   // opens on the ratio over-time map
    // For hitTest (a click steps the view): the histogram's box, drawn or not.
    const yT = yOf(D.lo + D.diff.length * D.step), yB = yOf(D.lo);
    if (yT != null && yB != null) this._clickGeo.push({ id: Z.id, x0: xs, x1: xs + W, y0: Math.min(yT, yB), y1: Math.max(yT, yB), size: { D, view } });
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      const row = b => {
        const ya = yOf(D.lo + (b + 1) * D.step), yb = yOf(D.lo + b * D.step);
        if (ya == null || yb == null) return null;
        const a = Math.round(ya);
        return [a, Math.max(a + 1, Math.round(yb))];
      };
      if (view === 'diff') {
        // Size minus count: gold where the shares bunch more than the
        // aVWAPs do, blue where the aVWAPs bunch more than the shares.
        for (let b = 0; b < D.diff.length; b++) {
          const r = D.diff[b] / D.m;
          if (Math.abs(r) < 0.02) continue;
          const R = row(b);
          if (!R) continue;
          const len = Math.abs(r) * W;
          ctx.fillStyle = `rgba(${r > 0 ? ZM_SIZE_RGB : ZM_COUNT_RGB},${(0.25 + 0.6 * Math.abs(r)).toFixed(3)})`;
          ctx.fillRect(xs, R[0], len, R[1] - R[0]);
        }
      } else if (view === 'both') {
        // The two distributions themselves, one scale, both bars from xs:
        // where they overlap (the shorter one's length) magenta; the longer
        // one's excess blue if it's count, gold if it's size.
        for (let b = 0; b < D.ce.length; b++) {
          const lc = D.ce[b] / D.mx * W, lv = D.cv[b] / D.mx * W;
          if (Math.max(lc, lv) < 0.5) continue;
          const R = row(b);
          if (!R) continue;
          const lo = Math.min(lc, lv), h = R[1] - R[0];
          if (lo > 0) { ctx.fillStyle = `rgba(${ZM_BOTH_OVERLAP_RGB},${ZM_BOTH_ALPHA[0]})`; ctx.fillRect(xs, R[0], lo, h); }
          if (lc > lv) { ctx.fillStyle = `rgba(${ZM_BOTH_COUNT_RGB},${ZM_BOTH_ALPHA[1]})`; ctx.fillRect(xs + lo, R[0], lc - lo, h); }
          else if (lv > lc) { ctx.fillStyle = `rgba(${ZM_BOTH_SIZE_RGB},${ZM_BOTH_ALPHA[2]})`; ctx.fillRect(xs + lo, R[0], lv - lo, h); }
        }
      } else if (view === 'ratio' || view === 'rmap') {
        if (view === 'rmap') this._drawSizeMap(ctx, e, Z, true);   // the ratio over time, today's ratio beside
        // The imbalance alone: size share ÷ count share at each price — the
        // average weight of the aVWAPs there against the average overall
        // (the difference is count share × (this − 1): this without the
        // crowding). Log scale, one-sided: gold where the
        // aVWAPs are heavier than average (older, more volume behind them),
        // blue where lighter (newer); full at ZM_RATIO_FULL× either way.
        // Opacity by the count share, so thin levels fade; levels under
        // ZM_RATIO_MIN of the most crowded left out (their ratio is noise).
        let cmax = 0;
        for (const x of D.ce) cmax = Math.max(cmax, x);
        const full = Math.log(ZM_RATIO_FULL);
        for (let b = 0; b < D.ce.length; b++) {
          const k = D.ce[b] / cmax;
          if (!(k >= ZM_RATIO_MIN)) continue;
          const R = row(b);
          if (!R) continue;
          const r = Math.max(-1, Math.min(1, Math.log(D.cv[b] / D.ce[b]) / full)), len = Math.abs(r) * W;
          if (len < 0.5) continue;
          ctx.fillStyle = `rgba(${r > 0 ? ZM_SIZE_RGB : ZM_COUNT_RGB},${(0.2 + 0.7 * Math.sqrt(k)).toFixed(3)})`;
          ctx.fillRect(xs, R[0], len, R[1] - R[0]);
        }
      } else {
        // Over time: every candle's size − count as of that candle, a column
        // each (gold heavier, blue lighter), with today's difference beside.
        this._drawSizeMap(ctx, e, Z);
        for (let b = 0; b < D.diff.length; b++) {
          const r = D.diff[b] / D.m;
          if (Math.abs(r) < 0.02) continue;
          const R = row(b);
          if (!R) continue;
          const len = Math.abs(r) * W;
          ctx.fillStyle = `rgba(${r > 0 ? ZM_SIZE_RGB : ZM_COUNT_RGB},${(0.25 + 0.6 * Math.abs(r)).toFixed(3)})`;
          ctx.fillRect(xs, R[0], len, R[1] - R[0]);
        }
      }
      ctx.restore();
    });
  }

  /** Size − count per candle as of it (no lookahead), cached per anchor and
   * extended as replay advances: each row the difference of the
   * volume-weighted and equal-weight shares, scaled by that row's largest
   * |difference| (−1 … 1), over the levels either distribution reaches. */
  _sizeRows(e, a, top) {
    let T = this._sizeTape;
    if (!T || T.a !== a || T.engine !== e || T.bars !== e._bars) T = this._sizeTape = { a, engine: e, bars: e._bars, rows: [] };
    for (let t = a + T.rows.length; t <= top; t++) {
      const Pe = fanDensity(e, a, t, true, false), Pv = fanDensity(e, a, t, false, false);
      if (!Pe || !Pv || !(Pe.sum > 0) || !(Pv.sum > 0)) { T.rows.push(null); continue; }
      const n = Pe.dens.length, r = new Float32Array(n);
      let m = 0, cm = 0;
      for (let b = 0; b < n; b++) {
        r[b] = Pv.dens[b] / Pv.sum - Pe.dens[b] / Pe.sum;
        m = Math.max(m, Math.abs(r[b]));
        cm = Math.max(cm, Pe.dens[b] / Pe.sum, Pv.dens[b] / Pv.sum);
      }
      if (!(m > 0)) { T.rows.push(null); continue; }
      for (let b = 0; b < n; b++) r[b] /= m;
      const on = b => Math.max(Pe.dens[b] / Pe.sum, Pv.dens[b] / Pv.sum) >= 0.01 * cm;
      let b0 = 0, b1 = n - 1;
      while (b0 < n && !on(b0)) b0++;
      while (b1 > b0 && !on(b1)) b1--;
      // The ratio map's data: log(size share ÷ count share), full (±1) at
      // ZM_RATIO_FULL× either way, and each level's count share against the
      // most crowded (k) — under ZM_RATIO_MIN its ratio is noise.
      const q = new Float32Array(n), k = new Float32Array(n), full = Math.log(ZM_RATIO_FULL);
      let ce = 0;
      for (let b = 0; b < n; b++) ce = Math.max(ce, Pe.dens[b]);
      for (let b = 0; b < n; b++) {
        k[b] = ce > 0 ? Pe.dens[b] / ce : 0;
        const c = Pe.dens[b] / Pe.sum, v = Pv.dens[b] / Pv.sum;
        q[b] = c > 0 && v > 0 ? Math.max(-1, Math.min(1, Math.log(v / c) / full)) : 0;
      }
      T.rows.push({ lo: Pe.lo, step: Pe.step, r, q, k, b0, b1 });
    }
    return T.rows;
  }

  /** The size step's over-time view: a column per candle, each level gold
   * (size share above count share — heavier, older money) or blue (lighter,
   * newer), stronger the larger its difference in that column; runs of the
   * same quantized tone merged. Levels under ZM_SMAP_MIN left out. */
  _drawSizeMap(ctx, e, Z, ratio = false) {
    const rows = this._sizeRows(e, Z.a, Z.top), ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    const yOf = p => this._series.priceToCoordinate(p), half = ts.options().barSpacing / 2;
    const from = Math.max(Z.a, Math.floor(range.from) - 1), to = Math.min(Z.top, Math.ceil(range.to) + 1);
    // Difference: tone by the scaled difference. Ratio (ratio = true): tone
    // by the log ratio, opacity also by how crowded the level is (in
    // ZM_RMAP_CROWD steps), levels under ZM_RATIO_MIN of the most crowded out.
    const tone = ratio
      ? (R, b) => {
          if (!(R.k[b] >= ZM_RATIO_MIN) || Math.abs(R.q[b]) < ZM_SMAP_MIN) return 0;
          const d = Math.sign(R.q[b]) * Math.max(1, Math.round(Math.abs(R.q[b]) * ZM_SMAP_STEPS));
          return d * 10 + Math.max(1, Math.round(Math.sqrt(R.k[b]) * ZM_RMAP_CROWD)) * Math.sign(d);
        }
      : (R, b) => (Math.abs(R.r[b]) < ZM_SMAP_MIN ? 0 : Math.sign(R.r[b]) * Math.max(1, Math.round(Math.abs(R.r[b]) * ZM_SMAP_STEPS)));
    const alpha = k => {
      const f = ratio ? Math.trunc(Math.abs(k) / 10) / ZM_SMAP_STEPS * (0.35 + 0.65 * (Math.abs(k) % 10) / ZM_RMAP_CROWD)
        : Math.abs(k) / ZM_SMAP_STEPS;
      return (ZM_SMAP_ALPHA[0] + (ZM_SMAP_ALPHA[1] - ZM_SMAP_ALPHA[0]) * f).toFixed(3);
    };
    for (let i = from; i <= to; i++) {
      const R = rows[i - Z.a], x = ts.logicalToCoordinate(i);
      if (!R || x == null) continue;
      let b = R.b0;
      while (b <= R.b1) {
        const k = tone(R, b);
        let e2 = b;
        while (e2 + 1 <= R.b1 && tone(R, e2 + 1) === k) e2++;
        if (k !== 0) {
          const ya = yOf(R.lo + (e2 + 1) * R.step), yb = yOf(R.lo + b * R.step);
          if (ya != null && yb != null) {
            ctx.fillStyle = `rgba(${k > 0 ? ZM_SIZE_RGB : ZM_COUNT_RGB},${alpha(k)})`;
            ctx.fillRect(x - half, ya, half * 2, yb - ya);
          }
        }
        b = e2 + 1;
      }
    }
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
