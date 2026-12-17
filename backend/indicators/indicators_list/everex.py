# This Source Code Form is subject to the terms of the Mozilla Public License,
# v. 2.0. If a copy of the MPL was not distributed with this file, You can
# obtain one at https://mozilla.org/MPL/2.0/.
#
# A Python port of "RedK Effort Versus Results Explorer v3.0" (EVEREX),
# © RedKTrader, March 2023 — TradingView Pine Script, MPL-2.0:
# https://www.tradingview.com/script/I5qJDPxT-RedK-EVEREX-Effort-Versus-Results-Explorer/
# Ported with its default settings (WMA everywhere but the simple lookback
# averages, RROF length 10, smooth 3, signal 5, lookback 20, bias 30). This
# file stays under the MPL-2.0; the rest of the project's VPA work
# (vpa.py / vpa.js) is independent of it.
"""
EVEREX — effort (relative volume) versus result (relative price strength),
per bar, in its own pane (osc_panes.everex_panes).

  EVX_nVol     effort: volume ÷ its lookback average, in coarse bands
               (Normalize: > 1.5 → 100, > 1.2 → 90, > 1.0 → 80, > 0.8 → 70,
               > 0.6 → 60, > 0.4 → 50, > 0.2 → 25, else 10)
  EVX_nPrice   result: −100 … +100, the mean of six signed measures — close
               within the bar, body ÷ range, body against its lookback average
               (Normalize), close within the 2-bar range, close change ÷ the
               2-bar range, close change against its lookback average
  EVX_Flow     bar flow: result × effort ÷ 100 (a volume-weighted strength)
  EVX_RROF     relative rate of flow, −100 … +100: an RSI of bull vs bear
               flow (WMA length), smoothed (WMA smooth)
  EVX_Signal   its signal line (WMA sig_length)
  EVX_Bias     the same RROF over bias_length (the longer-term sentiment)
  EVX_Mark     the bar's marker, signed by result's direction: ±1 MegaBar
               (|result| ≥ 80 and effort ≥ 80: a big move on big volume),
               ±2 Ease of Move (|result| ÷ effort ≥ 1.2: moving easily),
               ±3 compression (≤ 0.5: effort without result), 0 balanced
"""
import numpy as np
import pandas as pd


display_name = "EVEREX — Effort Versus Results (RedK port)"

param_descriptions = {
    'length':      "Rate-of-flow length (WMA of bull and bear flow).",
    'smooth':      "Smoothing of the RROF line (WMA).",
    'sig_length':  "Signal line length (WMA of the smoothed RROF).",
    'lookback':    "Lookback for the volume, body and close-change averages each bar is compared with.",
    'bias_length': "Length of the longer-term bias / sentiment RROF.",
}


def _normalize(value, avg):
    """EVEREX's Normalize(): the ratio in coarse bands, 0.1 … 1."""
    x = np.divide(value, avg, out=np.full(len(value), np.nan), where=avg > 0)
    out = np.select([x > 1.5, x > 1.2, x > 1.0, x > 0.8, x > 0.6, x > 0.4, x > 0.2],
                    [1.0, 0.9, 0.8, 0.7, 0.6, 0.5, 0.25], 0.1)
    return np.where(np.isnan(x), np.nan, out)


def _wma(s, n):
    """Pine's ta.wma: linearly weighted, the newest bar heaviest."""
    w = np.arange(1, n + 1, dtype=float)
    return pd.Series(s).rolling(n, min_periods=n).apply(lambda a: np.dot(a, w) / w.sum(), raw=True).to_numpy()


def _sma(s, n):
    return pd.Series(s).rolling(n, min_periods=n).mean().to_numpy()


def _rrof(bulls, bears, n):
    """2 · (100 − 100 / (1 + bulls / bears)) − 100 over WMA(n) averages."""
    b, r = _wma(bulls, n), _wma(bears, n)
    dx = np.divide(b, r, out=np.full(len(b), np.inf), where=r > 0)
    return np.where(np.isnan(b) | np.isnan(r), np.nan, 2 * (100 - 100 / (1 + dx)) - 100)


def calculate_everex(df, length=10, smooth=3, sig_length=5, lookback=20, bias_length=30):
    o, h, l, c = (df[k].to_numpy(dtype=float) for k in ('Open', 'High', 'Low', 'Close'))
    v = np.nan_to_num(df['Volume'].to_numpy(dtype=float), nan=1.0)
    n = len(c)
    with np.errstate(divide='ignore', invalid='ignore'):
        n_vol = _normalize(v, _sma(v, lookback)) * 100

        spread = c - o
        rng = h - l
        h2 = pd.Series(h).rolling(2, min_periods=2).max().to_numpy()
        l2 = pd.Series(l).rolling(2, min_periods=2).min().to_numpy()
        r2 = h2 - l2
        shift = np.r_[np.nan, np.diff(c)]

        bar_closing = np.where(rng > 0, 2 * (c - l) / rng * 100 - 100, np.nan)
        s2r = np.where(rng > 0, spread / rng * 100, np.nan)
        body_n = _normalize(np.abs(spread), _sma(np.abs(spread), lookback)) * 100 * np.sign(spread)
        closing_2 = np.where(r2 > 0, 2 * (c - l2) / r2 * 100 - 100, np.nan)
        shift_r2 = np.where(r2 > 0, shift / r2 * 100, np.nan)
        shift_n = _normalize(np.abs(shift), _sma(np.abs(shift), lookback)) * 100 * np.sign(shift)

        n_price = (bar_closing + s2r + body_n + closing_2 + shift_r2 + shift_n) / 6
        flow = n_price * n_vol / 100
        bulls = np.where(np.isnan(flow), np.nan, np.maximum(flow, 0))
        bears = np.where(np.isnan(flow), np.nan, -np.minimum(flow, 0))

        rrof_s = _wma(_rrof(bulls, bears, length), smooth)
        signal = _wma(rrof_s, sig_length)
        bias = _wma(_rrof(bulls, bears, bias_length), smooth)

        p = np.clip(n_price, -100, 100)
        nv = np.clip(n_vol, -100, 100)
        ratio = np.where(nv > 0, 100 * np.abs(p) / nv, np.nan)
        mega = (np.abs(p) >= 80) & (nv >= 80)
        mark = np.select([mega, ratio >= 120, ratio <= 50], [1, 2, 3], 0) * np.where(p > 0, 1, -1)
        mark = np.where(np.isnan(p) | np.isnan(ratio), 0, mark)

    idx = df.index
    return {
        'EVX_nVol':   pd.Series(n_vol, index=idx),
        'EVX_nPrice': pd.Series(n_price, index=idx),
        'EVX_Flow':   pd.Series(flow, index=idx),
        'EVX_RROF':   pd.Series(rrof_s, index=idx),
        'EVX_Signal': pd.Series(signal, index=idx),
        'EVX_Bias':   pd.Series(bias, index=idx),
        'EVX_Mark':   pd.Series(mark.astype(int), index=idx),
    }


def calculate_indicator(df, **params):
    return calculate_everex(df, **params)
