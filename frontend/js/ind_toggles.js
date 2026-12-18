/**
 * ind_toggles.js — per-indicator show/hide panel (chart page)
 *
 * A button next to the indicators (ind_conf) select opens a checklist of
 * whichever indicators the currently loaded chart can toggle — data stays
 * loaded either way, this only flips rendering on/off. Same
 * button+popover-panel pattern as the flagged-tickers panel (flags.js).
 *
 * Two instances share the same underlying state (replay.js's
 * getIndicatorState/toggleIndicatorVisible): the normal nav-bar one, and a
 * second one in #fs-header for fullscreen mode, where the nav bar is hidden
 * entirely — same relationship as #btn-flag-ticker / #fs-flag.
 */

import { api } from './api.js';
import { getIndicatorState, toggleIndicatorVisible, getCandleStyleState, setCandleStyle } from './replay.js';

let _displayNames = {}; // {indicatorName: display_name} — best-effort, falls back to raw name
let _candleSettingsOpen = false;   // the Candles row's ⚙ section, kept open across re-renders

function _label(name) {
  if (name === '__candles__') return 'Candles';
  if (name === '__volume__')  return 'Volume';
  // Per-pane entries ('oscillators:RSI', 'divergence:RSI') — indicator · pane.
  const pane = name.match(/^(oscillators|divergence):(.+)$/);
  if (pane) return `${_displayNames[pane[1]] || pane[1]} · ${pane[2]}`;
  return _displayNames[name] || name;
}

function _makeInstance(btnId, wrapId, panelId, listId) {
  const btnPanel = document.getElementById(btnId);
  const wrapEl   = document.getElementById(wrapId);
  const panelEl  = document.getElementById(panelId);
  const listEl   = document.getElementById(listId);
  if (!btnPanel || !wrapEl || !panelEl || !listEl) return null;
  return { btnPanel, wrapEl, panelEl, listEl };
}

function _renderPanel(inst) {
  inst.listEl.innerHTML = '';
  const state = getIndicatorState();
  if (!state.length) {
    const empty = document.createElement('div');
    empty.className = 'ind-toggle-empty';
    empty.textContent = 'No toggleable indicators loaded';
    inst.listEl.appendChild(empty);
    return;
  }
  for (const { name, visible } of state) {
    const row = document.createElement('label');
    row.className = 'ind-toggle-row';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = visible;
    cb.addEventListener('change', () => toggleIndicatorVisible(name, cb.checked));

    const nameEl = document.createElement('span');
    nameEl.className = 'ind-toggle-name';
    nameEl.textContent = _label(name);

    row.append(cb, nameEl);
    inst.listEl.appendChild(row);
    if (name === '__candles__') _candleSettings(inst, row);
  }
}

/** The Candles row's ⚙: a settings section under it — the candle style
 * (chart.js CANDLE_STYLES), how every bar is drawn. */
function _candleSettings(inst, row) {
  const gear = document.createElement('button');
  gear.type = 'button';
  gear.className = 'ind-toggle-gear' + (_candleSettingsOpen ? ' open' : '');
  gear.title = 'Candle settings';
  gear.textContent = '⚙';
  gear.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();   // not the row's checkbox
    _candleSettingsOpen = !_candleSettingsOpen;
    _renderPanel(inst);
  });
  row.appendChild(gear);
  if (!_candleSettingsOpen) return;

  const box = document.createElement('div');
  box.className = 'ind-toggle-settings';
  const head = document.createElement('div');
  head.className = 'ind-toggle-settings-head';
  head.textContent = 'Candle style';
  box.appendChild(head);
  const { styles, current } = getCandleStyleState();
  for (const st of styles) {
    const opt = document.createElement('label');
    opt.className = 'ind-toggle-row ind-toggle-sub';
    opt.title = st.desc;
    const rb = document.createElement('input');
    rb.type = 'radio';
    rb.name = `candle-style-${inst.listEl.id}`;
    rb.checked = st.id === current;
    rb.addEventListener('change', () => { setCandleStyle(st.id); _renderPanel(inst); });
    const lbl = document.createElement('span');
    lbl.className = 'ind-toggle-name';
    lbl.textContent = st.label;
    opt.append(rb, lbl);
    box.appendChild(opt);
  }
  inst.listEl.appendChild(box);
}

function _openPanel(inst)   { inst.panelEl.classList.add('open'); _renderPanel(inst); }
function _closePanel(inst)  { inst.panelEl.classList.remove('open'); }
function _togglePanel(inst) { inst.panelEl.classList.contains('open') ? _closePanel(inst) : _openPanel(inst); }

function _wireInstance(inst) {
  inst.btnPanel.addEventListener('click', () => { inst.btnPanel.blur(); _togglePanel(inst); });

  document.addEventListener('click', (e) => {
    if (!inst.panelEl.classList.contains('open')) return;
    if (inst.wrapEl.contains(e.target)) return;
    _closePanel(inst);
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && inst.panelEl.classList.contains('open')) _closePanel(inst);
  });
}

export async function initIndToggles() {
  const instances = [
    _makeInstance('btn-ind-toggle-panel', 'ind-toggle-wrap', 'ind-toggle-panel', 'ind-toggle-list'),
    _makeInstance('btn-fs-ind-toggle-panel', 'fs-ind-toggle-wrap', 'fs-ind-toggle-panel', 'fs-ind-toggle-list'),
  ].filter(Boolean);
  if (!instances.length) return; // page doesn't have the toggle UI

  try {
    const { display_names } = await api.get('/api/indicator-defaults');
    _displayNames = display_names || {};
  } catch { _displayNames = {}; }

  for (const inst of instances) _wireInstance(inst);
  // Shift+L changes the style too — keep an open menu's radios in step.
  window.addEventListener('candlestylechange', () => {
    for (const inst of instances) if (inst.panelEl.classList.contains('open')) _renderPanel(inst);
  });
}
