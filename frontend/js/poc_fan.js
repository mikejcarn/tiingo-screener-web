/**
 * poc_fan.js — the POC fan (the third Shift+N step, see chart.js DIST_MODES).
 *
 * Every candle c from the anchor on gets the POC line of its own σ-space
 * volume profile — the '.' cycle's (avwap_replay.js SIGPROF_*, _sigmaProfile):
 * volume of [c, top] by distance from c's aVWAP in σ, the busiest 0.1σ bin
 * followed along the aVWAP (aVWAP + z·σ at every bar, the bin's middle). One
 * thin orange line per candle, so where lines bunch up they add to a brighter band.
 *
 * A line's z is the POC as of `top`, so — as with the '.' profile's POC band —
 * a later bar that moves the busiest bin moves the whole line. Every line's
 * POC is kept per bar, though, so any earlier `top` is drawn exactly as it
 * stood then (replay steps back and forth without recomputing). A candle has
 * no line until SIGPROF_WARMUP bars after it.
 *
 * The average POC (yellow, over the orange lines): at every bar, the mean of the
 * POC lines drawn there, each counted once. As the lines, it uses each POC as of
 * `top`, so it moves when they do.
 *
 * Anchor view (the first Shift+N step, chart.js 'danchor'): only the anchor
 * candle's own line, in yellow — the same POC as the '.' cycle's profile —
 * with its 70% value area as a faint band (valueArea, as of `top` like the
 * POC). Clicking it (chart.js _pocMore) adds the 100%, 25% and 10% value
 * areas, stacking brighter toward the POC.
 *
 * History view (the second step, 'dhist'): the same line with every POC it
 * had before (pocRuns), orange, each from the anchor to the last bar it was
 * the POC. Clicking it carries each old level (once) on to `top`, dashed
 * orange, stronger the longer its line (anchor → where it stopped), then
 * the more bars in all it was the POC for, with an orange
 * dot where its POC stretch ended.
 *
 * Picks view (the fourth Shift+N step, chart.js 'dpicks'): an average POC line
 * from each key candle in [anchor, top] — the mean, at every bar, of the lines
 * of the candles from that one on (the yellow average as if anchored there):
 * from the highest high (red), the lowest low (teal) and the anchor (yellow,
 * the third step's average) when it's neither. The fan's own lines hidden; the
 * key candles take their line's color.
 *
 * Clicking the fan there (chart.js _pocPickFans) adds the fans themselves: every
 * line in the color of the latest key candle at or before its own candle —
 * after the newer of the high / low in its color, between them in the older
 * one's, before both orange (POC_PICK_FAN_RGB, red and aqua for contrast) —
 * under the averages. If the newest candles aren't old enough
 * for a line yet (SIGPROF_WARMUP), a key candle there has none.
 *
 * Cost: O(span) lines per new bar. Past POC_FAN_POINTS points in total, only
 * every stride-th candle gets a line.
 */

import { RGB_DEFAULT as VP_RGB_DEFAULT } from './volume_profile_series.js';
import { SIGPROF_Z, SIGPROF_STEP, SIGPROF_WARMUP, SIGPROF_SD_FLOOR_ATR, SIGPROF_ATR, SIGPROF_POC_RGB } from './avwap_replay.js';

const POC_FAN_POINTS      = 800000;
const POC_FAN_ALPHA       = [0.07, 0.3];   // line opacity, many lines … few
const POC_FAN_ALPHA_SCALE = 2.5;           // opacity = this / √lines, within those
const C_POC_AVG           = `rgba(${SIGPROF_POC_RGB},1)`;
const POC_AVG_WIDTH       = 2;
const POC_PICK_COLOR      = { max: 'rgba(239,83,80,1)', min: 'rgba(38,166,154,1)', anchor: C_POC_AVG };
const POC_PICK_WIDTH      = 2;
const POC_PICK_FAN_RGB    = { max: '255,70,70', min: '0,220,200', anchor: VP_RGB_DEFAULT };
const POC_HIST_ALPHA      = 0.55;   // the anchor's earlier POC lines (anchor view, clicked)
const POC_VA_PCT          = 0.7;    // value area share (as the '.' profile's)
const POC_VA_LEVELS       = [1, 0.7, 0.25, 0.1];   // the value areas shown when clicked, widest first
const POC_VA_FILL         = 0.07;   // the band between its edges (anchor view)
const POC_EXT_RGB         = VP_RGB_DEFAULT;  // carried-on old POCs (history view, clicked): orange, dashed
const POC_CUR_WIDTH       = 2.5;             // the current POC line in the history view
const POC_EXT_ALPHA       = [0.12, 0.85];    // their opacity, shortest … longest-lived level
const POC_EXT_WIDTH       = [1, 2.5];        // their width, likewise
const POC_EXT_LEN_W       = 0.65;            // strength share from line length (the rest: bars as POC)
const POC_EXT_DOT         = 2.5;             // px radius of the dot where a level stopped being the POC
const POC_HIT_PAD         = 4;      // px around the fan's lines that count as on it

export class PocFan {
  constructor(engine, a) {
    this.engine = engine;
    this.bars = engine._bars;
    this.a = a;
    const span = this.bars.length - a;
    this.stride = Math.max(1, Math.ceil(span * span / 2 / POC_FAN_POINTS));
    this.lines = [];      // { c, sq, bins, best, sd, poc } — sd / poc by bar − c
    this._to = a - 1;
  }

  /** Compute every line up to bar `top`. */
  extend(top) {
    const e = this.engine, N = this.bars.length, atr = e._getAtr(SIGPROF_ATR);
    const nb = Math.round(2 * SIGPROF_Z / SIGPROF_STEP), zMin = -SIGPROF_Z;
    for (let i = this._to + 1; i <= top; i++) {
      if ((i - this.a) % this.stride === 0) {
        this.lines.push({ c: i, sq: 0, bins: new Float64Array(nb), best: -1,
          sd: new Float32Array(N - i).fill(NaN), poc: new Int8Array(N - i).fill(-1) });
      }
      const v = e._volumes[i], lo = e._lows[i], hi = e._highs[i], tp = e._typical[i];
      for (const L of this.lines) {
        const j = i - L.c, m = this.mean(L.c, i);
        if (!Number.isNaN(m)) {
          const vol = e._cumVol[i] - (L.c > 0 ? e._cumVol[L.c - 1] : 0);
          L.sq += v * (tp - m) * (tp - m);
          const sd = Math.sqrt(L.sq / vol);
          L.sd[j] = sd;
          const d = Number.isNaN(atr[i]) ? sd : Math.max(sd, SIGPROF_SD_FLOOR_ATR * atr[i]);
          if (j >= SIGPROF_WARMUP && v > 0 && d > 0) {
            let za = (lo - m) / d, zb = (hi - m) / d;
            if (zb - za < SIGPROF_STEP) { const mid = (za + zb) / 2; za = mid - SIGPROF_STEP / 2; zb = mid + SIGPROF_STEP / 2; }
            const k0 = Math.max(0, Math.floor((za - zMin) / SIGPROF_STEP)), k1 = Math.min(nb - 1, Math.floor((zb - zMin) / SIGPROF_STEP));
            for (let k = k0; k <= k1; k++) {
              const l = zMin + k * SIGPROF_STEP, ov = Math.min(l + SIGPROF_STEP, zb) - Math.max(l, za);
              if (!(ov > 0)) continue;
              L.bins[k] += v * ov / (zb - za);
              // Bins only grow, so the busiest is the old one or one just added to
              // (the lowest of equals, as _vpPocValueArea).
              if (L.best < 0 || L.bins[k] > L.bins[L.best] || (L.bins[k] === L.bins[L.best] && k < L.best)) L.best = k;
            }
          }
        }
        L.poc[j] = L.best;
      }
    }
    this._to = Math.max(this._to, top);
  }

  /** The key candles of [a, top] (see the header): { max, min, anchor? } bar
   * indices — anchor only when it's neither. */
  picks(top) {
    const e = this.engine;
    let max = this.a, min = this.a;
    for (let i = this.a + 1; i <= top; i++) {
      if (e._highs[i] > e._highs[max]) max = i;
      if (e._lows[i] < e._lows[min]) min = i;
    }
    const out = { max, min };
    if (this.a !== max && this.a !== min) out.anchor = this.a;
    return out;
  }

  /** aVWAP anchored at c, at bar i. */
  mean(c, i) {
    const e = this.engine, vol = e._cumVol[i] - (c > 0 ? e._cumVol[c - 1] : 0);
    return vol > 0 ? (e._cumPV[i] - (c > 0 ? e._cumPV[c - 1] : 0)) / vol : NaN;
  }

  /** The anchor line's value areas as of `top`, in σ: { [pct]: { lo, hi } }
   * for each of POC_VA_LEVELS — the bin edges around its POC holding that
   * share of the volume, grown outward one
   * bin at a time toward the busier side (as avwap_replay.js _vpPocValueArea,
   * so it matches the '.' profile's). null before it has a POC. */
  valueArea(top) {
    if (this._va?.top === top) return this._va.va;
    const e = this.engine, a = this.a, L = this.lines[0], atr = e._getAtr(SIGPROF_ATR);
    const nb = Math.round(2 * SIGPROF_Z / SIGPROF_STEP), zMin = -SIGPROF_Z, bins = new Float64Array(nb);
    for (let i = a + SIGPROF_WARMUP; L && i <= top; i++) {
      const v = e._volumes[i], m = this.mean(a, i), sd = L.sd[i - a];
      if (!(v > 0) || Number.isNaN(m) || Number.isNaN(sd)) continue;
      const d = Number.isNaN(atr[i]) ? sd : Math.max(sd, SIGPROF_SD_FLOOR_ATR * atr[i]);
      if (!(d > 0)) continue;
      let za = (e._lows[i] - m) / d, zb = (e._highs[i] - m) / d;
      if (zb - za < SIGPROF_STEP) { const mid = (za + zb) / 2; za = mid - SIGPROF_STEP / 2; zb = mid + SIGPROF_STEP / 2; }
      const k0 = Math.max(0, Math.floor((za - zMin) / SIGPROF_STEP)), k1 = Math.min(nb - 1, Math.floor((zb - zMin) / SIGPROF_STEP));
      for (let k = k0; k <= k1; k++) {
        const l = zMin + k * SIGPROF_STEP, ov = Math.min(l + SIGPROF_STEP, zb) - Math.max(l, za);
        if (ov > 0) bins[k] += v * ov / (zb - za);
      }
    }
    let total = 0, poc = -1;
    for (let k = 0; k < nb; k++) { total += bins[k]; if (bins[k] > 0 && (poc < 0 || bins[k] > bins[poc])) poc = k; }
    // One pass outward from the POC, noting the edges as each level is reached.
    let va = null;
    if (poc >= 0) {
      va = {};
      let lo = poc, hi = poc, acc = bins[poc];
      for (const pct of [...POC_VA_LEVELS].sort((x, y) => x - y)) {
        while (acc < total * pct * (1 - 1e-12) && (lo > 0 || hi < nb - 1)) {
          const below = lo > 0 ? bins[lo - 1] : -1, above = hi < nb - 1 ? bins[hi + 1] : -1;
          if (above >= below) acc += bins[++hi]; else acc += bins[--lo];
        }
        va[pct] = { lo: zMin + lo * SIGPROF_STEP, hi: zMin + (hi + 1) * SIGPROF_STEP };
      }
    }
    this._va = { top, va };
    return va;
  }

  /** Every POC line L has had up to `top`: the stretches of bars its POC
   * stayed in one bin, oldest first — { z, end, bars } with end the last bar
   * of the stretch (the newest ends at top) and bars its length. */
  pocRuns(L, top) {
    const runs = [];
    for (let i = L.c; i <= top; i++) {
      const k = L.poc[i - L.c];
      if (k < 0) continue;
      const z = -SIGPROF_Z + (k + 0.5) * SIGPROF_STEP, r = runs.at(-1);
      if (r && r.z === z) { r.end = i; r.bars++; } else runs.push({ z, end: i, bars: 1 });
    }
    return runs;
  }

  /** Line L's POC as of `top`, in σ from its aVWAP (NaN if it has none yet). */
  zAt(L, top) {
    const k = top >= L.c ? L.poc[top - L.c] : -1;
    return k < 0 ? NaN : -SIGPROF_Z + (k + 0.5) * SIGPROF_STEP;
  }
}

/** Draws the ChartManager's _pocFan ({ fan, top }) under the candles. */
export class PocFanPrimitive {
  constructor(cm) {
    this._cm = cm;
    const renderer = { draw: target => this._draw(target) };
    this._views = [{ renderer: () => renderer, zOrder: () => 'bottom' }];
  }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._request = requestUpdate; }
  detached() { this._chart = this._series = this._request = null; }
  paneViews() { return this._views; }
  update() { this._request?.(); }

  /** Whether chart-local (x, y) is on the fan as last drawn: between its
   * lowest and highest line at the nearest bar, drawn or not. */
  hitTest(x, y) {
    const c = this._cols;
    if (!c) return false;
    let best = -1;
    for (let j = 0; j < c.xs.length; j++) {
      if (c.xs[j] == null || !(c.hi[j] >= c.lo[j])) continue;
      if (best < 0 || Math.abs(c.xs[j] - x) < Math.abs(c.xs[best] - x)) best = j;
    }
    return best >= 0 && Math.abs(c.xs[best] - x) <= Math.max(POC_HIT_PAD, c.half)
      && y >= c.lo[best] - POC_HIT_PAD && y <= c.hi[best] + POC_HIT_PAD;
  }

  _draw(target) {
    this._cols = null;
    const P = this._cm._pocFan;
    if (!P || !this._chart || !this._series) return;
    const { fan, top } = P, ts = this._chart.timeScale(), range = ts.getVisibleLogicalRange();
    if (!range) return;
    const from = Math.max(fan.a, Math.floor(range.from) - 1), to = Math.min(top, Math.ceil(range.to) + 1);
    if (to < from) return;
    const xs = [];
    for (let i = from; i <= to; i++) xs.push(ts.logicalToCoordinate(i));
    // Linear price scale: price → y is a straight line; others use the API.
    let toY = p => this._series.priceToCoordinate(p);
    if ((this._series.priceScale().options().mode ?? 0) === 0) {
      const y1 = this._series.priceToCoordinate(1), y2 = this._series.priceToCoordinate(2);
      if (y1 != null && y2 != null) { const k = y2 - y1, c = y1 - k; toY = p => c + k * p; }
    }
    if (P.view === 'anchor' || P.view === 'hist') {
      // Only the anchor's own line (always computed: stride counts from it).
      // 'anchor': with its value area (P.more, clicked on: every level of
      // POC_VA_LEVELS). 'hist': with every POC it had before, one line per
      // stretch of bars the POC stayed in one bin, from the anchor to the last
      // bar of that stretch (P.more, clicked on: carried on to `top`, dashed).
      const L = fan.lines[0];
      if (!L || Number.isNaN(fan.zAt(L, top))) return;
      const hist = P.view === 'hist';
      const runs = fan.pocRuns(L, top);              // [{ z, end }], oldest first
      const cur = runs.at(-1);
      // Old POCs, the current one's left out. Carried on (P.more): each level
      // once (its last stretch), weighted by all the bars it was the POC for.
      const old = [];
      if (hist) {
        const total = new Map();
        for (const r of runs) total.set(r.z, (total.get(r.z) ?? 0) + r.bars);
        const seen = new Set([cur.z]);
        for (let k = runs.length - 2; k >= 0; k--) {
          if (P.more && seen.has(runs[k].z)) continue;
          seen.add(runs[k].z);
          old.unshift({ ...runs[k], total: total.get(runs[k].z) });
        }
      }
      // Extension strength: mostly how long the old line is (anchor → where it
      // stopped, POC_EXT_LEN_W), then how many bars in all it was the POC (√).
      const maxLen = Math.max(1, ...old.map(r => r.end - L.c)), maxBars = Math.max(1, ...old.map(r => r.total));
      const strength = r => POC_EXT_LEN_W * (r.end - L.c) / maxLen + (1 - POC_EXT_LEN_W) * Math.sqrt(r.total / maxBars);
      const cols = { xs, lo: new Float64Array(xs.length).fill(Infinity), hi: new Float64Array(xs.length).fill(-Infinity),
        half: ts.options().barSpacing / 2 };
      this._cols = cols;
      this._anchorLine = [];           // [bar, price] of the current line, as drawn — for checks
      this._anchorRuns = hist ? [...old, cur] : [cur];   // for checks
      const vaAll = hist ? null : fan.valueArea(top);
      const levels = !vaAll ? [] : P.more ? POC_VA_LEVELS : [POC_VA_PCT];
      this._anchorVa = {};             // pct → [[bar, low, high]] prices, as drawn — for checks
      const mark = (q, y) => { if (y < cols.lo[q]) cols.lo[q] = y; if (y > cols.hi[q]) cols.hi[q] = y; };
      // One line at z from the anchor to bar `end`; returns its [bar, price] points.
      const path = (ctx, z, end, begin = L.c) => {
        const pts = [];
        ctx.beginPath();
        let pen = false;
        for (let i = Math.max(begin, from); i <= Math.min(end, to); i++) {
          const q = i - from, x = xs[q], sd = L.sd[i - L.c];
          const p = sd > 0 ? fan.mean(L.c, i) + z * sd : NaN;
          const y = !Number.isNaN(p) && x != null ? toY(p) : null;
          if (y == null) { pen = false; continue; }
          mark(q, y);
          pts.push([i, p]);
          if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
        }
        ctx.stroke();
        return pts;
      };
      target.useMediaCoordinateSpace(({ context: ctx }) => {
        ctx.save();
        ctx.lineJoin = 'round';
        // Value area bands: faint, so nested ones stack brighter toward the POC.
        for (const pct of levels) {
          const va = vaAll[pct];
          if (!va) continue;
          const lo = [], hi = [], got = this._anchorVa[pct] = [];
          for (let i = Math.max(L.c, from); i <= to; i++) {
            const q = i - from, x = xs[q], sd = L.sd[i - L.c], m = fan.mean(L.c, i);
            if (!(sd > 0) || x == null || Number.isNaN(m)) continue;
            const yl = toY(m + va.lo * sd), yh = toY(m + va.hi * sd);
            if (yl == null || yh == null) continue;
            lo.push([x, yl]); hi.push([x, yh]);
            mark(q, yl); mark(q, yh);  // clicks in the band count
            got.push([i, m + va.lo * sd, m + va.hi * sd]);
          }
          if (lo.length < 2) continue;
          ctx.fillStyle = `rgba(${SIGPROF_POC_RGB},${POC_VA_FILL})`;
          ctx.beginPath();
          hi.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
          for (let k = lo.length - 1; k >= 0; k--) ctx.lineTo(lo[k][0], lo[k][1]);
          ctx.closePath();
          ctx.fill();
        }
        // Old POC lines: solid orange while they were the POC, then (clicked
        // on) dashed orange to now — stronger the longer its line, then the
        // more bars it was the POC (see strength) — with an orange dot where
        // it stopped. Extensions first, so the orange draws over them.
        this._anchorExt = [];          // [z, strength] per extension, for checks
        if (P.more) {
          ctx.setLineDash([5, 4]);
          for (const r of old) {
            if (r.end >= top) continue;
            const k = strength(r);
            ctx.strokeStyle = `rgba(${POC_EXT_RGB},${(POC_EXT_ALPHA[0] + (POC_EXT_ALPHA[1] - POC_EXT_ALPHA[0]) * k).toFixed(3)})`;
            ctx.lineWidth = POC_EXT_WIDTH[0] + (POC_EXT_WIDTH[1] - POC_EXT_WIDTH[0]) * k;
            path(ctx, r.z, top, r.end);
            this._anchorExt.push([r.z, k]);
          }
          ctx.setLineDash([]);
        }
        ctx.strokeStyle = `rgba(${VP_RGB_DEFAULT},${POC_HIST_ALPHA})`;
        ctx.lineWidth = 1;
        for (const r of old) {
          const pts = path(ctx, r.z, r.end);
          const last = pts.at(-1);
          if (P.more && last && last[0] === r.end) {
            const x = xs[last[0] - from], y = toY(last[1]);
            if (x != null && y != null) {
              ctx.fillStyle = `rgba(${VP_RGB_DEFAULT},0.9)`;
              ctx.beginPath(); ctx.arc(x, y, POC_EXT_DOT, 0, 2 * Math.PI); ctx.fill();
            }
          }
        }
        // The current POC: yellow in the anchor view; in the history view
        // orange like the old ones, but solid and thicker.
        ctx.strokeStyle = hist ? `rgba(${VP_RGB_DEFAULT},1)` : C_POC_AVG;
        ctx.lineWidth = hist ? POC_CUR_WIDTH : POC_AVG_WIDTH;
        this._anchorLine = path(ctx, cur.z, top);
        ctx.restore();
      });
      return;
    }
    const lines = fan.lines.filter(L => L.c <= to && !Number.isNaN(fan.zAt(L, top)));
    const alpha = Math.max(POC_FAN_ALPHA[0], Math.min(POC_FAN_ALPHA[1], POC_FAN_ALPHA_SCALE / Math.sqrt(lines.length)));
    // Per visible bar: lines and Σ price, for their average.
    const nL = new Uint32Array(xs.length), sum = new Float64Array(xs.length);
    const picks = P.view === 'picks' ? P.picks : null;
    // Per visible bar: the y extent of every line, for hitTest.
    const cols = { xs, lo: new Float64Array(xs.length).fill(Infinity), hi: new Float64Array(xs.length).fill(-Infinity),
      half: ts.options().barSpacing / 2 };
    this._cols = cols;
    // A line's points: (x, y, column, price) for each bar, extent tracked.
    const walk = (L, z, fn) => {
      for (let i = Math.max(L.c, from); i <= to; i++) {
        const q = i - from, x = xs[q], sd = L.sd[i - L.c];
        const p = sd > 0 ? fan.mean(L.c, i) + z * sd : NaN;
        const y = !Number.isNaN(p) && x != null ? toY(p) : null;
        if (y != null) { if (y < cols.lo[q]) cols.lo[q] = y; if (y > cols.hi[q]) cols.hi[q] = y; }
        fn(x, y, q, p);
      }
    };
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.strokeStyle = `rgba(${VP_RGB_DEFAULT},${alpha})`;
      ctx.lineWidth = 1;
      // One stroke per line, so overlapping lines add up.
      if (!picks) for (let q = lines.length - 1; q >= 0; q--) {
        const L = lines[q], z = fan.zAt(L, top);
        ctx.beginPath();
        let pen = false;
        walk(L, z, (x, y, j, p) => {
          if (!Number.isNaN(p)) { nL[j]++; sum[j] += p; }
          if (y == null) { pen = false; return; }
          if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
        });
        ctx.stroke();
      }
      if (picks) {
        // The fans (clicked on): each line in the latest key candle's color at
        // or before it — one alpha per group, by its size, as the full fan.
        const starts = Object.entries(picks).sort((p, q) => q[1] - p[1]);   // newest first
        const groupOf = c => (starts.find(([, s]) => s <= c) ?? starts.at(-1))[0];
        if (P.fans) {
          const groups = {};
          for (const L of lines) (groups[groupOf(L.c)] ??= []).push(L);
          ctx.lineWidth = 1;
          for (const [kind, ls] of Object.entries(groups)) {
            ctx.strokeStyle = `rgba(${POC_PICK_FAN_RGB[kind]},${Math.max(POC_FAN_ALPHA[0], Math.min(POC_FAN_ALPHA[1], POC_FAN_ALPHA_SCALE / Math.sqrt(ls.length)))})`;
            for (const L of ls) {
              ctx.beginPath();
              let pen = false;
              walk(L, fan.zAt(L, top), (x, y) => {
                if (y == null) { pen = false; return; }
                if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
              });
              ctx.stroke();
            }
          }
        } else for (const L of lines) walk(L, fan.zAt(L, top), () => {});   // extent only, for hitTest
        // Each key candle's average POC: the mean, at every bar, of the lines
        // of the candles from it on — the yellow average as if anchored there.
        this._picked = {};             // [bar, average] per key candle, as drawn — for checks
        for (const [kind, s] of Object.entries(picks)) {
          const n = new Uint32Array(xs.length), sm = new Float64Array(xs.length);
          for (const L of lines) if (L.c >= s) walk(L, fan.zAt(L, top), (x, y, j, p) => { if (!Number.isNaN(p)) { n[j]++; sm[j] += p; } });
          const pts = this._picked[kind] = [];
          ctx.strokeStyle = POC_PICK_COLOR[kind];
          ctx.lineWidth = POC_PICK_WIDTH;
          ctx.beginPath();
          let pen = false;
          for (let j = 0; j < xs.length; j++) {
            const p = n[j] ? sm[j] / n[j] : NaN, y = n[j] && xs[j] != null ? toY(p) : null;
            if (y == null) { pen = false; continue; }
            pts.push([from + j, p]);
            if (pen) ctx.lineTo(xs[j], y); else { ctx.moveTo(xs[j], y); pen = true; }
          }
          ctx.stroke();
        }
        ctx.restore();
        return;
      }
      ctx.strokeStyle = C_POC_AVG;
      ctx.lineWidth = POC_AVG_WIDTH;
      ctx.beginPath();
      let pen = false;
      this._avg = [];                  // [bar, average], as drawn
      for (let i = from; i <= to; i++) {
        const q = i - from, p = nL[q] ? sum[q] / nL[q] : NaN, x = xs[q];
        const y = nL[q] && x != null ? toY(p) : null;
        if (y == null) { pen = false; continue; }
        this._avg.push([i, p]);
        if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
      }
      ctx.stroke();
      ctx.restore();
    });
  }
}
