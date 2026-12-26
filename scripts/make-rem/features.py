"""The same numbers as `features` in apps/api/browser/night/rem.ts. A test compares the two."""
import warnings

import numpy as np

warnings.filterwarnings("ignore", category=RuntimeWarning)


def features(heart, low, high, movement):
    """One row a minute, from that minute and the ones before it. NaN is a missing one."""
    span = high - low
    move = np.log(np.clip(movement, 2, 300))
    rows = np.full((len(heart), 13), np.nan)
    for i in range(len(heart)):
        def last(values, count):
            return values[max(0, i - count + 1) : i + 1]

        known = last(heart, 180)
        known = known[~np.isnan(known)]
        if len(known) < 5:
            continue
        tenth, quarter, middle, most = np.percentile(known, [10, 25, 50, 75])
        three, moved = np.nanmean(last(heart, 3)), last(move, 60)
        big = np.where(moved > np.log(15))[0]
        rows[i] = [
            three - tenth,
            (three - middle) / max(1.5, most - quarter),
            np.nanstd(last(heart, 5)),
            np.nanstd(last(heart, 10)),
            np.nanmean(np.abs(np.diff(last(heart, 10)))),
            np.nanmean(last(span, 3)),
            np.nanmean(last(span, 10)),
            move[i],
            np.nanmean(last(move, 3)),
            np.nanmean(last(move, 10)),
            np.nanmax(last(move, 10)),
            min(30, len(moved) - 1 - big[-1] if len(big) else 60),
            three - np.nanmean(last(heart, 30)),
        ]
    return rows
