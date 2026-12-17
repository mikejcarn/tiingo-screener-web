"""
Volume-price analysis (VPA / volume spread analysis) — each bar classified by
effort (volume) against result (spread, body and close), in the Wyckoff /
Coulling tradition. The live chart's Shift+K 'vpa' coloring (frontend/js/
vpa.js) runs the same rules; keep the two in step.

Per bar, from that bar and the ones before it only (no lookahead):
  vol     its volume ÷ the average of the previous VOL_N bars' volume
  pct     its volume's rank among the previous PCT_N bars' (0 … 1; 0.9 =
          above 90% of them — "extreme")
  spread  its range (high − low) ÷ ATR(ATR_N), a plain ATR_N-bar mean of true
          range, the first bar's high − low (as the chart's)
  body    |close − open| ÷ range;  upper / lower wick likewise
  clv     where it closed in its range: 0 at the low, 1 at the high (½ flat)
  trend   the close's change over the previous TREND_N bars, in ATR (up ≥
          +TREND_ATR, down ≤ −TREND_ATR); the longer trend the same over
          TREND_LONG bars (for pullback context)
  hh / ll the highest high / lowest low of the previous EXT_N bars
  up / down bar: close above / below the previous close

VPA_Signal — the first of these that fits (0: none), checked in the order
3, 4, 5, 1, 2, 16 / 17, 6 … 12, 18 / 19, 14, 13, 15 (the specific climaxes /
stopping volume before the generic upthrust / spring):
   1 upthrust          pokes above hh, closes in the bottom 30%, above-average
                       volume: a trap above resistance                (bearish)
   2 spring            the mirror below ll                            (bullish)
   3 buying climax     up bar, spread ≥ 1 ATR, extreme volume (pct), up trend,
                       at a new high, closed off its high (clv ≤ 0.7) (bearish)
   4 selling climax    down bar, spread ≥ 1 ATR, extreme volume, down trend,
                       at a new low, closed off its low (clv ≥ 0.3)   (bullish)
   5 stopping volume   down bar in a down trend, spread ≥ 1 ATR, high volume,
                       closing in its upper half: buyers absorbing    (bullish)
   6 bullish absorption  high volume, small body, long lower wick, closing
                       high (down thrust / pin bar): demand absorbed supply
   7 bearish absorption  the mirror: long upper wick, closing low
   8 absorption        very high volume on a small range with a small body and
                       no dominant wick: effort without result (direction
                       from context)
   9 effort > result (down)  down bar after a down bar, on clearly more
                       volume but moving less than half as far: buyers
                       defending                                      (bullish)
  10 effort < result (down)  down bar moving clearly further than the down bar
                       before it on clearly less volume: sellers exhausted
                                                                      (bullish)
  11 effort > result (up)    the mirror on up bars: sellers defending (bearish)
  12 effort < result (up)    the mirror: buyers exhausted             (bearish)
  13 no demand        up bar on less volume than each of the previous two and
                       below average, a spread of 1 ATR or less, with an upper
                       wick, in a longer down trend                   (bearish)
  14 no supply        the mirror: a quiet down bar with a lower wick, in a
                       longer up trend (a quiet pullback)             (bullish)
  15 test             dips below the previous low, closes in the top 40%, on
                       low volume and no wide spread: supply dried up (bullish)
  16 / 17 MegaBar     effort and result in harmony: volume ≥ 1.5× average, a
                      wide spread, a body ≥ 60% of it, closing in its top
                      (bottom) quarter — a real move with real conviction,
                      continuation in its direction    (up bullish / down bearish)
  18 / 19 ease of move  low effort, big result: volume ≤ 0.8× average, a spread
                      ≥ 1.2 ATR, a solid body, a strong close — price moving
                      freely, nothing in its way        (up bullish / down bearish)
  (16 – 19 take the idea of RedK's EVEREX MegaBar / Ease of Move, in this
  file's own measures.)

VPA_Strength — 0.25 … 1, how far past its thresholds the bar went.
VPA_Bias     — +1 bullish, −1 bearish, 0 neither, for scanning.
VPA_Confirm  — on the bar after a signal, that signal's code when this bar
               confirms it (else 0): a close in the signal's direction — on
               lower volume after a high-volume signal (climaxes, stopping
               volume, absorption), on higher volume after a quiet one (no
               demand / supply, test), on any volume after the rest. Known at
               the confirming bar, so still no lookahead.
"""
import numpy as np
import pandas as pd


display_name = "VPA — Volume-Price Analysis"

param_descriptions = {
    'vol_n':   "Bars in the volume average each bar is compared with (the bars before it).",
    'pct_n':   "Bars back for the volume percentile ('extreme' volume = above 90% of them).",
    'atr_n':   "ATR period for spread (a bar's range in ATR).",
    'trend_n': "Bars over which the short trend is measured (the close's change, in ATR).",
    'ext_n':   "Bars back for the recent high / low an upthrust, spring or climax reaches past.",
}

# Thresholds
HIGH_VOL      = 1.2    # upthrust / spring: above-average volume (× average)
ABS_VOL       = 1.5    # directional absorption
STOP_VOL      = 1.8    # stopping volume, neutral absorption
LOW_VOL       = 0.7    # test
EXTREME_PCT   = 0.9    # climaxes: volume above this share of the last pct_n bars
CLIMAX_SPREAD = 1.0    # climaxes / stopping volume: spread at least this, in ATR
WIDE          = 1.5    # wide spread, in ATR
NARROW        = 0.7    # narrow spread, in ATR
SMALL_BODY    = 0.3    # body at most this share of the range
LONG_WICK     = 0.5    # a dominant wick: at least this share of the range
WICK_MIN      = 0.2    # "has a wick": at least this share of the range
EFF_MORE      = 1.2    # effort vs result: clearly more volume (× the previous bar's)
EFF_LESS      = 0.8    # … clearly less
RES_LESS      = 0.5    # … moving at most this share of the previous bar's move
RES_MORE      = 1.3    # … or at least this multiple of it
MOVE_MIN      = 0.2    # … the previous bar's move at least this, in ATR (a real move)
TREND_ATR     = 1.0    # trends: change in ATR
TREND_LONG    = 20     # bars for the longer trend (no demand / no supply context)
MEGA_VOL      = 1.5    # MegaBar: volume at least this (× average)…
MEGA_BODY     = 0.6    # …a body at least this share of the range…
MEGA_CLOSE    = 0.75   # …closing this far toward its direction's end (spread ≥ WIDE)
EASE_VOL      = 0.8    # Ease of Move: volume at most this (× average)…
EASE_SPREAD   = 1.2    # …a spread at least this, in ATR…
EASE_BODY     = 0.5    # …and a body at least this share of the range

CODES = {1: 'upthrust', 2: 'spring', 3: 'buying climax', 4: 'selling climax', 5: 'stopping volume',
         6: 'bullish absorption', 7: 'bearish absorption', 8: 'absorption',
         9: 'effort > result (down)', 10: 'effort < result (down)',
         11: 'effort > result (up)', 12: 'effort < result (up)',
         13: 'no demand', 14: 'no supply', 15: 'test',
         16: 'MegaBar (up)', 17: 'MegaBar (down)', 18: 'ease of move (up)', 19: 'ease of move (down)'}
BIAS = {1: -1, 2: 1, 3: -1, 4: 1, 5: 1, 6: 1, 7: -1, 8: 0, 9: 1, 10: 1, 11: -1, 12: -1, 13: -1, 14: 1, 15: 1,
        16: 1, 17: -1, 18: 1, 19: -1}
HIGH_VOL_SIGNALS = {3, 4, 5, 6, 7, 8}   # confirmed on lower volume
QUIET_SIGNALS    = {13, 14, 15}         # confirmed on higher volume


def classify(open_, high, low, close, volume, vol_n=20, pct_n=60, atr_n=14, trend_n=10, ext_n=20):
    """(signal, strength, confirm) arrays — see the module docstring."""
    o, h, l, c = (np.asarray(x, dtype=float) for x in (open_, high, low, close))
    v = np.nan_to_num(np.asarray(volume, dtype=float))
    n = len(c)
    sig = np.zeros(n, dtype=int)
    stren = np.zeros(n)
    conf = np.zeros(n, dtype=int)

    tr = np.empty(n)
    if n:
        tr[0] = h[0] - l[0]
        pc = c[:-1]
        tr[1:] = np.maximum.reduce([h[1:] - l[1:], np.abs(h[1:] - pc), np.abs(l[1:] - pc)])
    atr = pd.Series(tr).rolling(atr_n, min_periods=atr_n).mean().to_numpy()
    vavg = pd.Series(v).rolling(vol_n, min_periods=vol_n).mean().shift(1).to_numpy()
    hh = pd.Series(h).rolling(ext_n, min_periods=ext_n).max().shift(1).to_numpy()
    ll = pd.Series(l).rolling(ext_n, min_periods=ext_n).min().shift(1).to_numpy()

    clamp = lambda x: min(1.0, max(0.0, x))
    start = max(vol_n, pct_n, ext_n, trend_n + 1, TREND_LONG + 1, atr_n, 2)
    for i in range(start, n):
        a = atr[i]
        if not (a > 0) or not (vavg[i] > 0):
            continue
        vr = v[i] / vavg[i]
        pct = float(np.mean(v[i - pct_n:i] < v[i]))
        rng = h[i] - l[i]
        sp = rng / a
        clv = (c[i] - l[i]) / rng if rng > 0 else 0.5
        body = abs(c[i] - o[i]) / rng if rng > 0 else 0.0
        uw = (h[i] - max(o[i], c[i])) / rng if rng > 0 else 0.0
        lw = (min(o[i], c[i]) - l[i]) / rng if rng > 0 else 0.0
        t_short = (c[i - 1] - c[i - 1 - trend_n]) / a
        t_long = (c[i - 1] - c[i - 1 - TREND_LONG]) / a
        up_trend, dn_trend = t_short >= TREND_ATR, t_short <= -TREND_ATR
        up_bar, dn_bar = c[i] > c[i - 1], c[i] < c[i - 1]
        quiet = v[i] < v[i - 1] and v[i] < v[i - 2]
        mv, mv_prev = c[i] - c[i - 1], c[i - 1] - c[i - 2]   # this and the previous close-to-close move

        s, k = 0, 0.0
        # The most specific first: climaxes and stopping volume (trend, spread
        # and volume all required) before the generic upthrust / spring —
        # on daily bars every stopping-volume bar is also at a new low.
        if up_bar and sp >= CLIMAX_SPREAD and pct >= EXTREME_PCT and up_trend and h[i] >= hh[i] and clv <= 0.7:
            s, k = 3, (pct - EXTREME_PCT) / (1 - EXTREME_PCT)
        elif dn_bar and sp >= CLIMAX_SPREAD and pct >= EXTREME_PCT and dn_trend and l[i] <= ll[i] and clv >= 0.3:
            s, k = 4, (pct - EXTREME_PCT) / (1 - EXTREME_PCT)
        elif dn_bar and dn_trend and sp >= CLIMAX_SPREAD and vr >= STOP_VOL and clv >= 0.5:
            s, k = 5, (vr - STOP_VOL) / STOP_VOL
        elif h[i] > hh[i] and clv <= 0.3 and vr >= HIGH_VOL:
            s, k = 1, (vr - HIGH_VOL) / (STOP_VOL - HIGH_VOL)
        elif l[i] < ll[i] and clv >= 0.7 and vr >= HIGH_VOL:
            s, k = 2, (vr - HIGH_VOL) / (STOP_VOL - HIGH_VOL)
        elif vr >= MEGA_VOL and sp >= WIDE and body >= MEGA_BODY and ((c[i] > o[i] and clv >= MEGA_CLOSE) or (c[i] < o[i] and clv <= 1 - MEGA_CLOSE)):
            s, k = (16 if c[i] > o[i] else 17), (vr - MEGA_VOL) / MEGA_VOL
        elif vr >= ABS_VOL and body <= SMALL_BODY and lw >= LONG_WICK and clv >= 0.6:
            s, k = 6, (vr - ABS_VOL) / ABS_VOL
        elif vr >= ABS_VOL and body <= SMALL_BODY and uw >= LONG_WICK and clv <= 0.4:
            s, k = 7, (vr - ABS_VOL) / ABS_VOL
        elif vr >= STOP_VOL and sp <= NARROW and body <= SMALL_BODY:
            s, k = 8, (vr - STOP_VOL) / STOP_VOL
        elif mv < 0 and mv_prev < -MOVE_MIN * a and v[i] >= EFF_MORE * v[i - 1] and -mv <= RES_LESS * -mv_prev:
            s, k = 9, (v[i] / v[i - 1] - EFF_MORE) / EFF_MORE
        elif mv < 0 and mv_prev < -MOVE_MIN * a and v[i] <= EFF_LESS * v[i - 1] and -mv >= RES_MORE * -mv_prev:
            s, k = 10, (EFF_LESS - v[i] / v[i - 1]) / EFF_LESS
        elif mv > 0 and mv_prev > MOVE_MIN * a and v[i] >= EFF_MORE * v[i - 1] and mv <= RES_LESS * mv_prev:
            s, k = 11, (v[i] / v[i - 1] - EFF_MORE) / EFF_MORE
        elif mv > 0 and mv_prev > MOVE_MIN * a and v[i] <= EFF_LESS * v[i - 1] and mv >= RES_MORE * mv_prev:
            s, k = 12, (EFF_LESS - v[i] / v[i - 1]) / EFF_LESS
        elif vr <= EASE_VOL and sp >= EASE_SPREAD and body >= EASE_BODY and ((c[i] > o[i] and clv >= 0.7) or (c[i] < o[i] and clv <= 0.3)):
            s, k = (18 if c[i] > o[i] else 19), (EASE_VOL - vr) / EASE_VOL
        elif dn_bar and quiet and vr < 1 and sp <= 1.0 and lw >= WICK_MIN and t_long >= TREND_ATR:
            s, k = 14, 1 - v[i] / max(v[i - 1], v[i - 2])
        elif up_bar and quiet and vr < 1 and sp <= 1.0 and uw >= WICK_MIN and t_long <= -TREND_ATR:
            s, k = 13, 1 - v[i] / max(v[i - 1], v[i - 2])
        elif l[i] < l[i - 1] and clv >= 0.6 and vr <= LOW_VOL and sp < WIDE:
            s, k = 15, (LOW_VOL - vr) / LOW_VOL
        if s:
            sig[i] = s
            stren[i] = clamp(k) * 0.75 + 0.25   # a signal is at least ¼ strong

    # Confirmations, each on the bar after its signal.
    for i in range(1, n):
        s = sig[i - 1]
        b = BIAS.get(s, 0)
        if not b:
            continue
        if not ((b > 0 and c[i] > c[i - 1]) or (b < 0 and c[i] < c[i - 1])):
            continue
        if s in HIGH_VOL_SIGNALS and not v[i] < v[i - 1]:
            continue
        if s in QUIET_SIGNALS and not v[i] > v[i - 1]:
            continue
        conf[i] = s
    return sig, stren, conf


def calculate_indicator(df, vol_n=20, pct_n=60, atr_n=14, trend_n=10, ext_n=20):
    sig, stren, conf = classify(df['Open'], df['High'], df['Low'], df['Close'], df['Volume'],
                                vol_n, pct_n, atr_n, trend_n, ext_n)
    idx = df.index
    return {
        'VPA_Signal':   pd.Series(sig, index=idx),
        'VPA_Strength': pd.Series(stren, index=idx),
        'VPA_Bias':     pd.Series([BIAS.get(s, 0) for s in sig], index=idx),
        'VPA_Confirm':  pd.Series(conf, index=idx),
    }
