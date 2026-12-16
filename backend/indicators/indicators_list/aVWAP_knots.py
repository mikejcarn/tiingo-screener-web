"""
aVWAP knots — where a fan of aVWAPs crosses itself (the chart's Shift+B
knots, as an indicator with its own oscillator pane; see osc_panes.py
knots_panes).

From an anchor — the latest peak or valley, found with an anchor_periods
rolling window — one aVWAP starts at every candle. Two of them, from candles
c1 < c2, cross at bar j exactly when the VWAP of c1 … c2−1 equals the VWAP of
c2 … j: since c2, price has averaged straight back to the earlier cohort's
cost basis. Many crossings at one time and price — a knot — is many cohorts'
cost bases being re-priced to the same level at once.

Per bar, from the fan of the anchor in force at that bar:
  KNOTS_Up    the bar's crossings where the younger aVWAP crossed above the
              older (teal), weighted by depth — the smaller of the two
              stretches the crossing matches (c1 … c2−1 and c2 … now), in
              typical bars' volume (the last 20 bars' average) — as a share of
              the largest bar (up or down) since the anchor, up to this bar.
  KNOTS_Down  the same for crossings below (red), negative.
  KNOTS_Tau   the fan's stack order, −1 … +1: over every pair of its aVWAPs,
              +1 when the younger sits above the older, −1 below, averaged.
              +1: every aVWAP above every older one (stacked for a rise);
              −1 stacked for a fall; near 0 tangled. From 10 bars after the
              anchor (too few lines for an order before).

No lookahead: a swing is detected with a window reaching anchor_periods // 2
bars past it, so it only becomes the anchor that many bars later, once that
window has closed; every value at a bar uses bars up to it alone. A new
anchor restarts the fan (the scale and the order start over).
"""
import bisect
import math

import numpy as np
import pandas as pd


display_name = "aVWAP — Knots"

param_descriptions = {
    'anchor_type':    "Which swings anchor the fan: 'either' (the latest peak or valley, whichever is more recent), 'peak' or 'valley'.",
    'anchor_periods': "Rolling window for the swing detection: a bar is a peak (valley) when its high (low) is the highest (lowest) within this many bars centred on it. It only becomes the anchor once the window has closed — half this many bars later — so nothing uses later bars. Larger: fewer, more major anchors.",
}

_VOL_N   = 20    # depth: in typical bars' volume, the last this many bars' average
_TAU_MIN = 10    # the stack order from this many bars after the anchor


def _swings(high, low, periods, anchor_type):
    """[(bar confirmed, swing bar)] in order — a swing at s, confirmed at s + R."""
    n = len(high)
    R = max(1, periods // 2)
    L = R
    hi = pd.Series(high).rolling(L + R + 1, center=True, min_periods=1).max().to_numpy()
    lo = pd.Series(low).rolling(L + R + 1, center=True, min_periods=1).min().to_numpy()
    out = []
    for s in range(L, n - R):
        is_peak = anchor_type in ('either', 'peak') and high[s] == hi[s]
        is_valley = anchor_type in ('either', 'valley') and low[s] == lo[s]
        if is_peak or is_valley:
            out.append((s + R, s))
    return out


def _run(a, t_from, t_to, cv, cp, typical, out_up, out_dn, out_tau):
    """The fan from anchor a, stepped bar by bar up to t_to; outputs written
    for bars t_from … t_to."""
    cv0 = lambda c: cv[c - 1] if c > 0 else 0.0
    cp0 = lambda c: cp[c - 1] if c > 0 else 0.0

    def val(c, j):
        w = cv[j] - cv0(c)
        return (cp[j] - cp0(c)) / w if w > 0 else typical[c]

    order = [a]              # candles sorted by value as of the last bar
    conc = 0                 # Σ over pairs of ±1 (younger above older = +1)
    pairs = 0
    mx = 0.0
    for t in range(a + 1, t_to + 1):
        vbar = (cv[t] - cv[t - _VOL_N]) / _VOL_N if t >= _VOL_N else cv[t] / (t + 1)
        now = {c: val(c, t) for c in order}
        prev = {c: val(c, t - 1) for c in order}
        up = dn = 0.0
        # Re-sort by the new values (insertion sort): every swap is a crossing.
        for i in range(1, len(order)):
            c = order[i]
            vc = now[c]
            k = i - 1
            while k >= 0 and now[order[k]] > vc:
                o = order[k]
                young, old = (c, o) if c > o else (o, c)
                is_up = now[young] > now[old]
                w = min(cv0(young) - cv0(old), cv[t] - cv0(young)) / vbar if vbar > 0 else 0.0
                if is_up:
                    up += w
                else:
                    dn += w
                conc += 2 if is_up else -2
                order[k + 1] = o
                k -= 1
            order[k + 1] = c
        # The line born at t joins: the youngest, above the ones below it.
        vt = val(t, t)
        vals = [now[c] for c in order]
        pos = bisect.bisect_right(vals, vt)
        conc += pos - (len(order) - pos)
        pairs += len(order)
        order.insert(pos, t)
        mx = max(mx, up, dn)
        if t >= t_from:
            out_up[t] = up / mx if mx > 0 else 0.0
            out_dn[t] = -dn / mx if mx > 0 else 0.0
            out_tau[t] = conc / pairs if pairs and t - a >= _TAU_MIN else math.nan


def calculate_avwap_knots(df, anchor_type='either', anchor_periods=50):
    n = len(df)
    high = df['High'].to_numpy(dtype=float)
    low = df['Low'].to_numpy(dtype=float)
    close = df['Close'].to_numpy(dtype=float)
    vol = np.nan_to_num(df['Volume'].to_numpy(dtype=float))
    typical = (high + low + close) / 3
    cv = np.cumsum(vol)
    cp = np.cumsum(vol * typical)

    out_up = np.full(n, math.nan)
    out_dn = np.full(n, math.nan)
    out_tau = np.full(n, math.nan)

    anchor_type = anchor_type if anchor_type in ('either', 'peak', 'valley') else 'either'
    swings = _swings(high, low, int(anchor_periods), anchor_type)
    # Segments: from each swing's confirmation bar to the bar before the next's.
    for k, (conf, s) in enumerate(swings):
        end = (swings[k + 1][0] - 1) if k + 1 < len(swings) else n - 1
        if end < conf:
            continue
        _run(s, conf, end, cv, cp, typical, out_up, out_dn, out_tau)

    idx = df.index
    return {
        'KNOTS_Tau':  pd.Series(out_tau, index=idx),
        'KNOTS_Up':   pd.Series(out_up, index=idx),
        'KNOTS_Down': pd.Series(out_dn, index=idx),
    }


def calculate_indicator(df, **params):
    return calculate_avwap_knots(df, **params)
