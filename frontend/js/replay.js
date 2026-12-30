/**
 * replay.js — bar-by-bar replay controller
 *
 * Connects to /ws/replay/{ticker}/{timeframe}/{ind_conf} and drives
 * ChartManager one bar at a time. Also handles the controls bar UI.
 */

import { ChartManager, CANDLE_STYLES } from './chart.js';
import { claimCancelKeys } from './help.js';

const API = window.location.origin;

let chart    = null;
let ws       = null;
let bars     = [];        // full preloaded bar array
let styles   = {};        // col → {color,width,lineStyle} from server
let panes    = [];        // oscillator pane layouts from server (osc_panes.py)
let N        = 0;
let current  = 0;
let playing  = false;
let fps      = 2;
let playTimer = null;
let autoFit    = localStorage.getItem('replay_autofit') === 'true';
let lockMode   = localStorage.getItem('replay_lock_mode')   || null;
let lockValue  = localStorage.getItem('replay_lock_value')  || null;
let lockValue2 = localStorage.getItem('replay_lock_value2') || null;
let indicatorColumns  = {};        // {indicatorName: [col, ...]} from the latest 'meta' message
let segmentIndicators = {};        // {indicatorName: segmentType} — subset of indicatorColumns that's segment-backed (FVG/OB/BoS_CHoCH/liquidity/gaps), routed to setSegmentVisible instead of setIndicatorVisible
let hiddenIndicators  = new Set(); // indicator names currently hidden, for the active ind_conf
let currentIndConf    = null;
let currentTicker     = null;   // for the '*' screenshot's file name
let _lastChartX     = null;  // last known mouse x over the chart, in #chart-local px — for '.' hover-anchor
let _lastChartY     = null;  // last known mouse y over the chart, in #chart-local px — for Alt+Space measurement
let _measureActive  = false; // mid live-measurement (started by Alt+Click or Alt+Space)
let _measureStart   = null;  // {x, y} in #chart-local pixel coords — the locked start point
let _rangeStartIdx  = null;  // bar index marked by ',' — the next '.' finalizes a ranged aVWAP there (see the keydown handling)
const chartEl = document.getElementById('chart'); // module-scoped — read by both _wireControls() and _wireKeys()

// DOM refs
const scrubber    = document.getElementById('scrubber');
const barInput    = document.getElementById('bar-input');
const barTotal    = document.getElementById('bar-total');
const dateInput   = document.getElementById('date-input');
const dateEnd     = document.getElementById('date-end');
const fpsInput    = document.getElementById('fps-input');
const btnPlay     = document.getElementById('btn-play');
const btnAutoFit  = document.getElementById('btn-autofit');
const status      = document.getElementById('status');

// ── Init ─────────────────────────────────────────────────────

let controlsWired = false;
let keysWired     = false;
let _restoreDate  = null;

function _hiddenIndicatorsKey(indConf) {
  return `ind_toggle_hidden_${indConf}`;
}

function _loadHiddenIndicators(indConf) {
  try {
    const raw = localStorage.getItem(_hiddenIndicatorsKey(indConf));
    const set = new Set(raw ? JSON.parse(raw) : []);
    set.delete('__volume__'); // briefly stored per-config before going global
    return set;
  } catch { return new Set(); }
}

function _saveHiddenIndicators() {
  if (currentIndConf == null) return;
  try {
    localStorage.setItem(_hiddenIndicatorsKey(currentIndConf), JSON.stringify([...hiddenIndicators]));
  } catch {}
}

// Synthetic entry for the base candlestick series itself — not tied to any
// indicator/config, so it lives outside indicatorColumns but shares the same
// hidden-set/persistence/toggle mechanics as everything else in the panel.
const CANDLES_KEY = '__candles__';
// Same idea for the volume histogram along the chart's bottom edge — but
// global rather than per-ind_conf (volume isn't part of any config), so its
// hidden state lives in its own localStorage key, not hiddenIndicators.
const VOLUME_KEY  = '__volume__';
let volumeHidden  = localStorage.getItem('replay_volume_hidden') === 'true';

function _applyIndicatorVisibility() {
  if (!chart) return;
  chart.setCandlesVisible(!hiddenIndicators.has(CANDLES_KEY));
  chart.setVolumeVisible(!volumeHidden);
  for (const [name, cols] of Object.entries(indicatorColumns)) {
    const visible = !hiddenIndicators.has(name);
    const segType = segmentIndicators[name];
    if (segType) chart.setSegmentVisible(segType, visible);
    else chart.setIndicatorVisible(cols, visible);
  }
}

/** [{name, visible}] for whichever indicators (+ candles) the current chart can toggle. */
export function getIndicatorState() {
  const candles = { name: CANDLES_KEY, visible: !hiddenIndicators.has(CANDLES_KEY) };
  const volume  = { name: VOLUME_KEY,  visible: !volumeHidden };
  const indicators = Object.keys(indicatorColumns).map(name => ({ name, visible: !hiddenIndicators.has(name) }));
  return [candles, volume, ...indicators];
}

/** The indicator menu's Candles ⚙: { styles: CANDLE_STYLES, current }. */
export function getCandleStyleState() {
  const current = chart?.candleStyle ?? 'standard';   // (candle styles reset on each page load)
  return { styles: CANDLE_STYLES, current };
}
export function setCandleStyle(id) {
  if (chart) chart.setCandleStyle(id);
}

export function toggleIndicatorVisible(name, visible) {
  if (name === VOLUME_KEY) {
    volumeHidden = !visible;
    try { localStorage.setItem('replay_volume_hidden', volumeHidden); } catch {}
    chart?.setVolumeVisible(visible);
    return;
  }
  if (visible) hiddenIndicators.delete(name); else hiddenIndicators.add(name);
  _saveHiddenIndicators();
  if (!chart) return;
  const segType = segmentIndicators[name];
  if (name === CANDLES_KEY) chart.setCandlesVisible(visible);
  else if (segType) chart.setSegmentVisible(segType, visible);
  else chart.setIndicatorVisible(indicatorColumns[name] || [], visible);
}

/** win: a dataset's bar window key ('' = full history) — which stored results to load. */
export function initReplay(ticker, timeframe, indConf, restoreDate = null, win = '') {
  // Clean up previous instance
  if (ws)    { ws.close(); ws = null; }
  if (chart) { chart.destroy(); }
  bars    = [];
  styles  = {};
  panes   = [];
  N       = 0;
  current = 0;
  _restoreDate = restoreDate || null;
  setPlaying(false);
  _measureActive = false;
  _measureStart  = null;
  _lastChartX    = null;
  _lastChartY    = null;
  indicatorColumns  = {};
  segmentIndicators = {};
  currentIndConf    = indConf;
  currentTicker     = ticker;
  hiddenIndicators  = _loadHiddenIndicators(indConf);

  chart = new ChartManager(document.getElementById('chart'));
  // An oscillator pane's × — same as unticking it in the show/hide panel.
  chart.onPaneClose = id => toggleIndicatorVisible(id, false);
  _setStatus('connecting…');
  _connectWS(ticker, timeframe, indConf, win);
  if (!controlsWired) { _wireControls(); controlsWired = true; }
  if (!keysWired)     { _wireKeys();     keysWired     = true; }
}

function _findBarByDate(targetDate) {
  for (let i = bars.length - 1; i >= 0; i--) {
    const d = (bars[i]?.Date || bars[i]?.date || '').slice(0, 10);
    if (d <= targetDate) return i;
  }
  return 0;
}

function _dateAt(idx) {
  const b = bars[Math.max(0, Math.min(N - 1, idx))];
  return (b?.Date || b?.date || '').slice(0, 10);
}

// Resolves a lock-value string to a bar index — plain digits are a bar #,
// anything else is treated as a date (first bar on/after it).
function _resolveIndex(value, fallback) {
  if (value == null || value === '') return fallback;
  if (/^\d+$/.test(value)) return parseInt(value, 10);
  let idx = N - 1;
  for (let i = 0; i < N; i++) {
    if ((bars[i]?.Date || bars[i]?.date || '').slice(0, 10) >= value) { idx = i; break; }
  }
  return idx;
}

// ── WebSocket ─────────────────────────────────────────────────

function _connectWS(ticker, timeframe, indConf, win = '') {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const url   = `${proto}://${location.host}/ws/replay/${ticker}/${timeframe}/${indConf}`
    + (win ? `?win=${encodeURIComponent(win)}` : '');

  ws = new WebSocket(url);

  ws.onopen = () => { _setStatus('loading…'); };

  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'meta') {
      N      = msg.total;
      styles = msg.styles || {};
      panes  = msg.panes  || [];
      indicatorColumns  = msg.indicator_columns  || {};
      segmentIndicators = msg.segment_indicators || {};
      return;
    }
    if (msg.type === 'bars') {
      bars = msg.data;
      _onAllLoaded();
      return;
    }
    if (msg.type === 'replay_events') {
      chart.loadEvents(msg);
      // Dynamic-engine anchor pools (e.g. aVWAP_minmax) only exist after this —
      // re-apply hidden state now so persisted toggles reach them too.
      _applyIndicatorVisibility();
      chart.fitContentReliably();
      return;
    }
    if (msg.type === 'error') {
      _setStatus(msg.detail);
    }
  };

  ws.onerror = () => _setStatus('connection error');
}

function _onAllLoaded() {
  _setStatus('');
  scrubber.max = N - 1;
  barTotal.textContent = N - 1;
  const lastBar = bars[N - 1];
  dateEnd.textContent = (lastBar?.Date || lastBar?.date || '').slice(0, 10) || '—';
  chart.load(bars, styles, panes);
  chart.fitContent();
  _applyIndicatorVisibility();
  const target = _restoreDate ? _findBarByDate(_restoreDate) : N - 1;
  _restoreDate = null;
  jump(target);
  _applyLock();
}

// ── Playback ──────────────────────────────────────────────────

export function getChartRange() {
  return chart ? chart.getVisibleRange() : null;
}

export function getCurrentBarInfo() {
  if (!bars.length) return null;
  const b = bars[current];
  return { bar: current, date: (b?.Date || b?.date || '').slice(0, 10) };
}

export function applyRangeLock(mode, value, value2) {
  lockMode   = mode   || null;
  lockValue  = value  || null;
  lockValue2 = value2 || null;
  _applyLock();
}

export function clearRangeLock() {
  lockMode = null;
  lockValue = null;
  lockValue2 = null;
}

function _applyLock() {
  if (!chart || !lockMode || !bars.length) return;
  if (lockMode === 'start') {
    jump(0);
  } else if (lockMode === 'end') {
    jump(N - 1);
  } else if (lockMode === 'bar' && lockValue) {
    jump(parseInt(lockValue));
  } else if (lockMode === 'date' && lockValue) {
    let idx = N - 1;
    for (let i = 0; i < N; i++) {
      if ((bars[i]?.Date || bars[i]?.date || '').slice(0, 10) >= lockValue) { idx = i; break; }
    }
    jump(idx);
  } else if (lockMode === 'range' && lockValue) {
    // Windows the initial view to [start, end] — full history stays loaded
    // underneath, so scrubbing/stepping/playing past either edge still works.
    const startIdx = _resolveIndex(lockValue, 0);
    const endIdx   = _resolveIndex(lockValue2, N - 1);
    jump(endIdx);
    chart.setVisibleRange(_dateAt(startIdx), _dateAt(endIdx));
  } else if (lockMode === 'recent' && lockValue) {
    const count    = Math.max(1, parseInt(lockValue) || N);
    const endIdx   = N - 1;
    const startIdx = Math.max(0, endIdx - count + 1);
    jump(endIdx);
    chart.setVisibleRange(_dateAt(startIdx), _dateAt(endIdx));
  }
}

export function jump(n) {
  current = Math.max(0, Math.min(N - 1, n));
  chart.reveal(current);
  _updateBarInfo();
  if (autoFit) chart.fitContent();
}

function setPlaying(val) {
  // If starting play from the last bar, rewind to 0 first
  if (val && N > 0 && current >= N - 1) jump(0);
  playing = val;
  btnPlay.textContent = playing ? '⏸' : '▶';
  if (playing) {
    _tick();
  } else {
    clearTimeout(playTimer);
  }
}

function _tick() {
  if (!playing) return;
  if (current >= N - 1) { setPlaying(false); return; }
  jump(current + 1);
  playTimer = setTimeout(_tick, 1000 / fps);
}

function _updateBarInfo() {
  const b = bars[current];
  const date = b ? (b.Date || b.date || '').slice(0, 10) : '';
  barInput.value = current;
  scrubber.value = current;
  if (date) dateInput.value = date;
}

// ── Auto-fit ─────────────────────────────────────────────────

function _setAutoFit(val) {
  autoFit = val;
  btnAutoFit.classList.toggle('active', autoFit);
  try { localStorage.setItem('replay_autofit', autoFit); } catch {}
  if (autoFit && chart) chart.fitContent();
}

// ── Controls wiring ───────────────────────────────────────────

function _wireControls() {
  fpsInput.value = fps;
  btnAutoFit.classList.toggle('active', autoFit);

  // Blur after click so spacebar doesn't also fire the keydown handler (double-toggle)
  btnPlay.addEventListener('click', () => { btnPlay.blur(); setPlaying(!playing); });
  btnAutoFit.addEventListener('click', () => { btnAutoFit.blur(); _setAutoFit(!autoFit); });

  document.getElementById('btn-step-back').addEventListener('click',  () => { setPlaying(false); jump(current - 1); });
  document.getElementById('btn-step-fwd').addEventListener('click',   () => { setPlaying(false); jump(current + 1); });
  document.getElementById('btn-first').addEventListener('click', () => { setPlaying(false); jump(0); });
  document.getElementById('btn-last').addEventListener('click',  () => { setPlaying(false); jump(N - 1); });

  scrubber.addEventListener('input',  () => { setPlaying(false); jump(parseInt(scrubber.value)); });
  scrubber.addEventListener('change', () => { setPlaying(false); jump(parseInt(scrubber.value)); });

  document.getElementById('chart').addEventListener('dblclick', (e) => {
    if (!chart || !N) return;
    const rect    = e.currentTarget.getBoundingClientRect();
    const logical = chart.logicalAtX(e.clientX - rect.left);
    if (logical == null) return;
    setPlaying(false);
    jump(Math.round(logical));
  });

  // '.' — place/remove a manual anchored VWAP at whichever candle is under
  // the cursor. ',' — mark the candle under the cursor as a range start;
  // the next '.' finalizes it as a ranged aVWAP between the two points —
  // same modifiers, same meaning, as a normal tap: '.' alone is plain
  // (a second '.' over it adds stdev bands), Shift+. the average
  // aVWAP, Alt+. the aVWAP fan. A second ','
  // on the same candle places an anchor + Volume Profile growing to "now"
  // (start and end are effectively the same point); a second ',' on a
  // different candle a ranged aVWAP + Volume Profile — the Volume Profile
  // tool lives on ',' (see the keydown handling below; Escape still cancels
  // a pending ',' outright). Alt+Click or Alt+Space — lock a measurement
  // start point (at the click position, or wherever the mouse last was
  // over the chart for the keyboard version); move the mouse freely to
  // explore the $ / % change live; click again, or press Alt+Space again,
  // to dismiss it.

  // A delayed hover tooltip (HOVER_TIP_MS still over it) for views that
  // offer one — the Shift+D size step's histogram (chart.zoneMapTooltipAt).
  const HOVER_TIP_MS = 1500;
  let _tipEl = null, _tipTimer = null, _tipPos = null;
  const hideTip = () => {
    clearTimeout(_tipTimer); _tipTimer = null;
    if (_tipEl) _tipEl.style.display = 'none';
  };
  const showTip = () => {
    if (!_tipPos) return;
    const rect = chartEl.getBoundingClientRect();
    const text = chart?.zoneMapTooltipAt?.(_tipPos.x - rect.left, _tipPos.y - rect.top)?.text;
    if (!text) return;
    if (!_tipEl) {
      _tipEl = document.createElement('div');
      Object.assign(_tipEl.style, {
        position: 'fixed', zIndex: 1000, maxWidth: '340px', padding: '6px 8px', pointerEvents: 'none',
        background: 'rgba(20,22,28,0.94)', color: '#ddd', border: '1px solid rgba(255,255,255,0.15)',
        borderRadius: '4px', font: '11px/1.4 sans-serif', whiteSpace: 'pre-line',
      });
      document.body.appendChild(_tipEl);
    }
    _tipEl.textContent = text;
    _tipEl.style.display = 'block';
    const w = _tipEl.offsetWidth, h = _tipEl.offsetHeight;
    _tipEl.style.left = `${Math.max(4, Math.min(_tipPos.x + 14, window.innerWidth - w - 4))}px`;
    _tipEl.style.top = `${Math.max(4, Math.min(_tipPos.y + 14, window.innerHeight - h - 4))}px`;
  };

  chartEl.addEventListener('mousemove', (e) => {
    const rect = chartEl.getBoundingClientRect();
    _lastChartX = e.clientX - rect.left;
    _lastChartY = e.clientY - rect.top;
    // Any move hides the tooltip and restarts its wait.
    hideTip();
    _tipPos = { x: e.clientX, y: e.clientY };
    const tip = chart?.zoneMapTooltipAt?.(_lastChartX, _lastChartY);
    if (tip) _tipTimer = setTimeout(showTip, tip.ms ?? HOVER_TIP_MS);
  });
  chartEl.addEventListener('mouseleave', () => { _lastChartX = null; _lastChartY = null; _tipPos = null; hideTip(); });
  chartEl.addEventListener('mousedown', hideTip);

  // Toggles the live measurement: starts it locked at (x, y) if idle, clears it
  // if already active — shared by Alt+Click (event coords) and Alt+Space (last
  // known mouse position over the chart, since a keypress has no coords of its own).
  function _toggleMeasureAt(x, y) {
    if (_measureActive) {
      chart.clearMeasure();
      _measureActive = false;
      _measureStart  = null;
      return;
    }
    _measureStart  = { x, y };
    _measureActive = true;
    chart.updateMeasure(_measureStart.x, _measureStart.y, _measureStart.x, _measureStart.y);
  }

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (document.activeElement?.tagName === 'INPUT') return;
    if (!chart || !N) return;

    // '*' — save the chart (every pane, with what's drawn on it; no crosshair)
    // as a PNG named after the ticker and the current bar's date.
    if (e.key === '*' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const date = (bars[current]?.Date || bars[current]?.date || '').slice(0, 10);
      chart.saveScreenshot(`${currentTicker || 'chart'}${date ? '_' + date : ''}.png`);
      return;
    }

    // e.code (physical key), not e.key, for the period key: e.altKey makes
    // it the aVWAP fan, e.ctrlKey / e.metaKey the ranked fan.
    // Undo: Shift+X (capital X — lowercase letters start a ticker search in
    // browse.js, capitals are this app's single-key commands) or Ctrl+Z.
    if ((e.key === 'X' && !e.ctrlKey && !e.metaKey && !e.altKey) || (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      chart.undoManualAnchor();
      return;
    }
    // ',' marks whichever candle is under the cursor as a pending range
    // start — no click/drag/key-hold needed, just hover there. The next
    // '.' (anywhere else) finalizes it: a plain '.' draws a ranged aVWAP
    // between the two points, Shift+. the average aVWAP, Alt+. a fan
    // across the range — same modifiers, same meaning, as a normal tap;
    // a second ',' (or '<') pairs a Volume Profile (below), Shift+K
    // colors the candles in the range only. (Not '/' — that's already bound app-wide to toggleTheme in
    // browse.js, which would fire on the same keypress.)
    if (e.code === 'Comma' && !e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      if (_lastChartX == null) return;
      const barIdx = chart.barIndexAtX(_lastChartX);
      if (barIdx == null) return;
      if (_rangeStartIdx != null) {
        if (Math.abs(barIdx - _rangeStartIdx) <= 2) {
          // ',' again on (near enough) the same candle — a normal
          // (non-ranged) Volume Profile that grows to "now" (or, over an
          // existing one, cycles its mode — same as '<').
          chart.toggleManualAnchorAtX(_lastChartX, false, true);
        } else {
          // ',' on a different candle — a ranged Volume Profile.
          chart.createRangedAnchorAtX(_rangeStartIdx, _lastChartX, false, true);
        }
        _rangeStartIdx = null;
        chartEl.style.cursor = '';
        return;
      }
      _rangeStartIdx = barIdx;
      chartEl.style.cursor = 'crosshair';
      return;
    }
    // '<' (Shift+,) — the one-key form of ',' ',': a Volume Profile
    // anchored at the hovered candle, growing to "now" (after ',' — across
    // the marked range instead). '<'
    // again over its anchor (or a ranged one's end) cycles the profile's
    // mode, as Shift+K / Shift+J cycle the candle coloring.
    if ((e.key === '<' || (e.code === 'Comma' && e.shiftKey)) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (_lastChartX == null) return;
      const barIdx = chart.barIndexAtX(_lastChartX);
      if (barIdx == null) return;
      if (_rangeStartIdx != null && Math.abs(barIdx - _rangeStartIdx) > 2) {
        chart.createRangedAnchorAtX(_rangeStartIdx, _lastChartX, false, true);
      } else {
        chart.toggleManualAnchorAtX(_lastChartX, false, true);
      }
      _rangeStartIdx = null;
      chartEl.style.cursor = '';
      return;
    }
    // Alt+, — a '<' volume profile's high / low pair; again over it steps
    // both halves through the profile's modes, then removes it (see
    // avwap_replay.js cyclePairAt).
    if (e.code === 'Comma' && e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
      e.preventDefault();
      if (_lastChartX != null) chart.cyclePairAtX(_lastChartX);
      return;
    }
    // Ctrl+, — the '<' Volume Profile drawn as a heatmap (each level a band
    // across the span, its value as opacity), same modes; after ',' —
    // across the marked range. Ctrl+, again over its anchor (or a ranged
    // one's end) cycles the mode.
    if (e.code === 'Comma' && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      if (_lastChartX == null) return;
      const barIdx = chart.barIndexAtX(_lastChartX);
      if (barIdx == null) return;
      if (_rangeStartIdx != null && Math.abs(barIdx - _rangeStartIdx) > 2) {
        chart.createRangedAnchorAtX(_rangeStartIdx, _lastChartX, false, 'heat');
      } else {
        chart.toggleManualAnchorAtX(_lastChartX, false, 'heat');
      }
      _rangeStartIdx = null;
      chartEl.style.cursor = '';
      return;
    }
    // Shift+M — the '<' profile's aVWAP set without the profile: the hovered
    // candle's aVWAP, its other-side aVWAP and the average aVWAP, coded by
    // that range's Volume Profile (after ',' — across the marked range).
    // Shift+M again over its anchor (or a ranged one's end) cycles the
    // coding. (Plain letters start a ticker search — browse.js.)
    if (e.key === 'M' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (_lastChartX == null) return;
      const barIdx = chart.barIndexAtX(_lastChartX);
      if (barIdx == null) return;
      if (_rangeStartIdx != null && Math.abs(barIdx - _rangeStartIdx) > 2) {
        chart.createRangedAnchorAtX(_rangeStartIdx, _lastChartX, false, 'lines');
      } else {
        chart.toggleManualAnchorAtX(_lastChartX, false, 'lines');
      }
      _rangeStartIdx = null;
      chartEl.style.cursor = '';
      return;
    }
    // Alt+. — aVWAP fan: an aVWAP at every candle from the hovered one to
    // the current bar (growing to "now"), weighted by swing significance;
    // after ',' it fans across the marked range instead, every line
    // stopping at the range's end.
    // Ctrl+. — the same full set ranked by the max-volume / max-wick scores:
    // the strongest lines solid and labelled, the rest faint context
    // (',' first for a range).
    // Either again over a fan's first anchor (or a ranged fan's end) cycles
    // its coloring instead of making another.
    if (e.code === 'Period' && (e.altKey || e.ctrlKey || e.metaKey) && !(e.altKey && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      if (_lastChartX == null) return;
      const kind = e.altKey ? 'sig' : 'rank';
      if (_rangeStartIdx != null) {
        chart.createRangedFanAtX(_rangeStartIdx, _lastChartX, kind);
        _rangeStartIdx = null;
        chartEl.style.cursor = '';
      } else if (!chart.cycleFanAtX(_lastChartX, kind)) {
        chart.createFanAtX(_lastChartX, kind);
      }
      return;
    }
    // '.' cycles: aVWAP → + stdev bands (pressed again over its anchor, or
    // a ranged one's end) → fan shape colored by σ zone (no bands or line)
    // → removed.
    // Shift+. the same for the average aVWAP (mean of the aVWAPs from every
    // candle since the anchor).
    if (e.code === 'Period' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if (_lastChartX == null) return;
      const what = e.shiftKey ? 'avg' : false;
      if (_rangeStartIdx != null) {
        chart.createRangedAnchorAtX(_rangeStartIdx, _lastChartX, false, what);
        _rangeStartIdx = null;
        chartEl.style.cursor = '';
      } else {
        chart.toggleManualAnchorAtX(_lastChartX, false, what);
      }
      return;
    }
    if (e.key === ' ' && e.altKey) {
      e.preventDefault();
      if (!_measureActive && (_lastChartX == null || _lastChartY == null)) return;
      _toggleMeasureAt(_lastChartX, _lastChartY);
    }
  });

  // Where the last press started — a click ending a drag (panning the
  // chart) doesn't count as a click on what's under it.
  let _pressAt = null;
  chartEl.addEventListener('mousedown', (e) => { _pressAt = { x: e.clientX, y: e.clientY }; });

  chartEl.addEventListener('click', (e) => {
    if (!chart || !N) return;
    if (_measureActive) {
      _toggleMeasureAt(); // args unused when clearing
      return;
    }
    const rect = chartEl.getBoundingClientRect();
    if (e.altKey) {
      _toggleMeasureAt(e.clientX - rect.left, e.clientY - rect.top);
      return;
    }
    // Plain click on a σ-space profile ('.' / Shift+.) or a '<' / Ctrl+,
    // profile: cycle the picked one's click view / value area (on its line
    // first, else the brightest under the cursor); Shift+click: toggle its
    // developing view. Else, plain only, on a Ctrl+. ranked fan: toggle its
    // support / resistance coloring.
    const moved = _pressAt && Math.hypot(e.clientX - _pressAt.x, e.clientY - _pressAt.y) > 4;
    if (moved) return;
    const cx = e.clientX - rect.left, cy = e.clientY - rect.top;
    // First of all, plain only: an anchor candle ('.' / Shift+.) — its base color.
    if (!e.shiftKey && chart.cycleAnchorColorAt(cx, cy)) return;
    // Then, plain only: the Shift+N key-candle step — its fans on / off.
    if (!e.shiftKey && chart.togglePocPickFansAt(cx, cy)) return;
    if (!e.shiftKey && chart.toggleClusterLinesAt(cx, cy)) return;   // Shift+A members ↔ every aVWAP
    if (e.shiftKey && chart.toggleClusterProfileAt(cx, cy)) return;  // Shift+A liquidity vs volume fan: profile ↔ aVWAPs only
    if (e.shiftKey && chart.widenPinchZoneAt(cx, cy)) return;        // Shift+H pinch: density POC zones wider, their aVWAPs drawn (3 steps → back)
    if (e.shiftKey && chart.widenZoneLevelsAt(cx, cy)) return;       // Shift+D size step: wider density levels (0.25 → 0.5 ATR → back)
    if (!e.shiftKey && chart.toggleZoneTapeAt(cx, cy)) return;       // Shift+D tape: purple / orange ↔ teal / red
    if (!e.shiftKey && chart.toggleKnotGreyAt(cx, cy)) return;       // Shift+B: a crossing — half circles ∪∩ (teal/red, default → contests → grey) → minimal → rings → chevrons ˄˅ (grey → teal/red) → slashes ╱╲ (grey → teal/red) → dots → new beginnings → links → links' new beginnings → lines (→ grey aVWAPs, first step) → grey aVWAPs + minimal dots → half circles
    if (!e.shiftKey && chart.toggleDensityWeightAt(cx, cy)) return;
    if (!e.shiftKey && chart.clickVpsplitAt(cx, cy)) return;   // Shift+K HVN / LVN split: a candle in its span — ↔ relative volume
    if (!e.shiftKey && chart.clickTriAt(cx, cy)) return;       // the Triangles candle style: (one view now — falls through to fading)
    if (!e.shiftKey && chart.clickRibbonAt(cx, cy)) return;    // the Ribbon candle style: lines → stems → pins → plain → color
    if (chart.toggleProfileAt(cx, cy, e.shiftKey) || e.shiftKey) return;
    if (chart.toggleFanSrAt(cx, cy)) return;
    chart.toggleFaintAt(cx, cy);   // last: a plain click on a candle — Standard: its next view (plain / faded / equivolume / new territory); else fades / restores the candles
  });

  window.addEventListener('mousemove', (e) => {
    if (!_measureActive || !_measureStart || !chart) return;
    const rect = chartEl.getBoundingClientRect();
    chart.updateMeasure(_measureStart.x, _measureStart.y, e.clientX - rect.left, e.clientY - rect.top);
  });

  // Recover from a lost keyup/mouseup (e.g. Alt+Tab stole focus mid-gesture)
  window.addEventListener('blur', () => {
    _measureActive = false;
    _measureStart  = null;
    if (chart) chart.clearMeasure();
    _rangeStartIdx = null;
    chartEl.style.cursor = '';
  });

  fpsInput.addEventListener('change', () => {
    fps = Math.max(1, Math.min(60, parseInt(fpsInput.value) || 2));
    fpsInput.value = fps;
  });
  document.getElementById('fps-spin-up').addEventListener('click',   () => { fps = Math.min(60, fps + 1); fpsInput.value = fps; });
  document.getElementById('fps-spin-down').addEventListener('click', () => { fps = Math.max(1,  fps - 1); fpsInput.value = fps; });

  barInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const n = parseInt(barInput.value);
      if (!isNaN(n)) { setPlaying(false); jump(n); }
      barInput.blur();
    }
    if (e.key === 'Escape') { barInput.value = current; barInput.blur(); }
  });
  barInput.addEventListener('focus', () => barInput.select());
  barInput.addEventListener('blur',  () => { barInput.value = current; });
  barInput.addEventListener('input', () => { barInput.value = barInput.value.replace(/[^0-9]/g, ''); });

  dateInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const q = dateInput.value.trim();
      let target = N - 1;
      for (let i = 0; i < N; i++) {
        const d = (bars[i]?.Date || bars[i]?.date || '').slice(0, 10);
        if (d >= q) { target = i; break; }
      }
      setPlaying(false); jump(target); dateInput.blur();
    }
    if (e.key === 'Escape') { dateInput.blur(); }
  });
  dateInput.addEventListener('input', () => {
    dateInput.value = dateInput.value.replace(/[^0-9\-]/g, '');
  });
}

// ── Keyboard ──────────────────────────────────────────────────

function _wireKeys() {
  // Shift+X / Ctrl+Z are undo here (below), so the shared cancel keys
  // (help.js) only act as Escape while something is pending to cancel.
  claimCancelKeys(() => _measureActive || _rangeStartIdx != null || !!chart?._maxPaneId);
  // Esc with an oscillator pane maximized restores just that pane — capture
  // phase + stopImmediatePropagation so nothing else (measurement cancel,
  // blur, fullscreen) also reacts to the same press.
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && chart?.restoreMaximizedPane()) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (_measureActive) {
        if (chart) chart.clearMeasure();
        _measureActive = false;
        _measureStart  = null;
      }
      if (_rangeStartIdx != null) {
        _rangeStartIdx = null;
        chartEl.style.cursor = '';
      }
      document.activeElement?.blur();
      return;
    }
    if (document.activeElement.tagName === 'INPUT') return;
    if (e.key === ' ' && !e.altKey) { e.preventDefault(); setPlaying(!playing); } // Alt+Space is the measurement shortcut instead
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === 'ArrowRight' && !e.shiftKey && !ctrl) { e.preventDefault(); setPlaying(false); jump(current + 1); }
    if (e.key === 'ArrowLeft'  && !e.shiftKey && !ctrl) { e.preventDefault(); setPlaying(false); jump(current - 1); }
    if (e.key === 'ArrowRight' && e.shiftKey)  { e.preventDefault(); setPlaying(false); jump(current + 20); }
    if (e.key === 'ArrowLeft'  && e.shiftKey)  { e.preventDefault(); setPlaying(false); jump(current - 20); }
    if (e.key === 'Home' || (e.key === 'ArrowLeft'  && ctrl)) { e.preventDefault(); setPlaying(false); jump(0); }
    if (e.key === 'End'  || (e.key === 'ArrowRight' && ctrl)) { e.preventDefault(); setPlaying(false); jump(N - 1); }
    if (e.key === 'ArrowUp'   && !e.shiftKey) { e.preventDefault(); fps = Math.min(60, fps + 1); fpsInput.value = fps; }
    if (e.key === 'ArrowDown' && !e.shiftKey) { e.preventDefault(); fps = Math.max(1, fps - 1);  fpsInput.value = fps; }
    if (e.key === 'Backspace') { e.preventDefault(); _setAutoFit(!autoFit); }
    // Shift+K — cycle live candle coloring (standard → σ distance from the
    // latest stdev-band aVWAP → relative volume → standard).
    // After ',' it colors only the marked range (from the ',' candle to the
    // one under the mouse), each mode computed from that range alone.
    // Shift+J — the same modes drawn sliced: each candle filled price by
    // price (see chart.js CandleSlicePrimitive).
    // Alt+Shift+K in the 'lambda' coloring — flip its long / short reading.
    if ((e.key === 'K' || e.key === 'k') && e.altKey && e.shiftKey && !ctrl && chart.flipLambdaSide()) {
      e.preventDefault();
    }
    // Shift+L — the next candle style (also in the indicator menu: Candles ⚙).
    if (e.key === 'L' && !ctrl && !e.altKey) {
      e.preventDefault();
      chart.cycleCandleStyle();
      return;
    }
    if ((e.key === 'K' || e.key === 'J') && !ctrl && !e.altKey) {
      e.preventDefault();
      const sliced = e.key === 'J';
      if (_rangeStartIdx != null && _lastChartX != null) {
        chart.setCandleRangeAtX(_rangeStartIdx, _lastChartX, sliced);
        _rangeStartIdx = null;
        chartEl.style.cursor = '';
      } else {
        chart.cycleCandleMode(_lastChartX, sliced);
      }
    }
    // Shift+N — the POC fan (chart.js DIST_MODES): the anchor's POC line + value area → + its old POCs
    // POC from each key candle → standard. Same anchoring and ',' ranges as Shift+K; keeps
    // the current whole / sliced drawing (Shift+K / Shift+J switch it).
    if (e.key === 'N' && !ctrl && !e.altKey) {
      e.preventDefault();
      const sliced = chart.candleSliced;
      if (_rangeStartIdx != null && _lastChartX != null) {
        chart.setCandleRangeAtX(_rangeStartIdx, _lastChartX, sliced, 'dist');
        _rangeStartIdx = null;
        chartEl.style.cursor = '';
      } else {
        chart.cycleCandleMode(_lastChartX, sliced, 'dist', _lastChartY);   // y: over the drawn distribution → steps it
      }
    }
    // Alt+H — aVWAP density profile from the candle under the mouse (several
    // can be shown); again over its candle steps it (see chart.js
    // toggleDensityAtX). Click one: its views.
    if (e.code === 'KeyH' && e.altKey && !ctrl && !e.shiftKey) {
      e.preventDefault();
      if (_lastChartX != null) chart.toggleDensityAtX(_lastChartX);
    }
    // Shift+H — a pinch from the candle under the mouse (the high / low
    // pair's fans as direction butterflies, their density POCs and the volume
    // profile); again over its candle: the purple / orange volume profile; again:
    // removed. (Swapped with Alt+H so the
    // pinch is on the easier key.)
    if (e.key === 'H' && !ctrl && !e.altKey) {
      e.preventDefault();
      if (_lastChartX == null) return;
      if (_rangeStartIdx != null) {
        // ',' then Shift+H: the pinch over the marked window (anchored on its
        // first candle, everything stopping at its end).
        chart.setPinchRangeAtX(_rangeStartIdx, _lastChartX, _lastChartY);
        _rangeStartIdx = null;
        chartEl.style.cursor = '';
      } else {
        chart.togglePinchAtX(_lastChartX, _lastChartY);   // y: the candle's high or low as the anchor
      }
    }
    // Shift+A — aVWAP clusters from the candle under the mouse (',' first:
    // over the marked window): every candle's aVWAP since, their high-density
    // zones and the aVWAPs that make them (avwap_cluster.js); again over its
    // anchor steps it, then removes it.
    if (e.key === 'A' && !ctrl && !e.altKey) {
      e.preventDefault();
      if (_lastChartX == null) return;
      if (_rangeStartIdx != null) {
        chart.setClusterRangeAtX(_rangeStartIdx, _lastChartX);
        _rangeStartIdx = null;
        chartEl.style.cursor = '';
      } else {
        chart.toggleClusterAtX(_lastChartX);
      }
    }
    // Shift+D — aVWAP density zone maps from the candle under the mouse
    // (',' first: over the marked window): zone tape → persistence →
    // size vs count → confluence with the volume profile (avwap_zones.js);
    // again over its anchor steps it, then removes it. (Shift+D deletes a
    // config on the other pages; on the chart it's only this.)
    if (e.key === 'D' && !ctrl && !e.altKey) {
      e.preventDefault();
      if (_lastChartX == null) return;
      if (_rangeStartIdx != null) {
        chart.setZoneMapRangeAtX(_rangeStartIdx, _lastChartX);
        _rangeStartIdx = null;
        chartEl.style.cursor = '';
      } else {
        chart.toggleZoneMapAtX(_lastChartX);
      }
    }
    // Shift+B — aVWAP knots from the candle under the mouse (',' first: over
    // the marked window): where its fan crosses itself → + the knot levels
    // (avwap_knots.js); again over its anchor removes it.
    if (e.key === 'B' && !ctrl && !e.altKey) {
      e.preventDefault();
      if (_lastChartX == null) return;
      if (_rangeStartIdx != null) {
        chart.setKnotRangeAtX(_rangeStartIdx, _lastChartX);
        _rangeStartIdx = null;
        chartEl.style.cursor = '';
      } else {
        chart.toggleKnotAtX(_lastChartX);
      }
    }
    // Shift+V — same toggle as the Volume row in the show/hide panel.
    if (e.key === 'V' && !ctrl && !e.altKey) {
      e.preventDefault();
      toggleIndicatorVisible(VOLUME_KEY, volumeHidden);
    }
    if (/^[0-9]$/.test(e.key)) { e.preventDefault(); barInput.focus(); barInput.value = e.key; }
  });
}

// ── Helpers ───────────────────────────────────────────────────

function _setStatus(msg) {
  status.textContent = msg;
  status.style.display = msg ? 'block' : 'none';
}
