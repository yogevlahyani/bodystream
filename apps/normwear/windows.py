"""Cuts a day of raw samples into the short windows that the model looks at."""
import gzip
import json

import numpy as np

WIDTH = {"i64": "<i8", "i32": "<i4", "f32": "<f4"}
MISSING = -2147483648
CHANNELS = ("ppg", "x", "y", "z")
# One window each minute. All of them would take ten times as long.
MINUTE = 60_000
# What the model takes at a time. At the watch's 25 a second this is 15.6 seconds. The model learned from
# 65 a second, but on recordings of 15 people it did better with the signal as it is than stretched to 65.
SAMPLES = 389
STEP = 40
# In ms. A longer silence than this is a gap.
GAP = 200
# How many minutes away the nearest good pulse may be. Off the wrist and on the charger there is none.
# While the arm moves a lot the watch often can't read it for a while.
NEAR = 2
# Where in the minute to start, in ms: the middle, or else the nearest place without a gap.
STARTS = [22_000 + sign * i * 2_000 for i in range(12) for sign in ((1, -1) if i else (1,))]


def read(raw):
    """The streams of one file. The format is described in packages/blocks/src/index.ts."""
    raw = gzip.decompress(raw)
    at = 8 + int.from_bytes(raw[4:8], "little")
    streams = {}
    for s in json.loads(raw[8:at])["streams"]:
        streams[s["name"]] = columns = {}
        for name, kind in s["columns"]:
            columns[name] = np.frombuffer(raw, WIDTH[kind], s["count"], at)
            at += columns[name].nbytes
    return streams


def join(files):
    """The pulse, light and movement of all files, in order. Only what the watch calls good."""
    parts = {"heart_rate": [], "ppg": [], "accelerometer": []}
    for raw in files:
        streams = read(raw)
        if c := streams.get("heart_rate"):
            parts["heart_rate"].append(c["t"][(c["status"] == 1) & (c["bpm"] > 0)][:, None])
        if c := streams.get("ppg"):
            good = (c["green_status"] == 0) & (c["green"] != MISSING)
            parts["ppg"].append(np.stack((c["t"], c["green"]), 1)[good])
        if c := streams.get("accelerometer"):
            good = (c["x"] != MISSING) & (c["y"] != MISSING) & (c["z"] != MISSING)
            parts["accelerometer"].append(np.stack((c["t"], c["x"], c["y"], c["z"]), 1)[good])
    joined = {}
    for name, columns in {"heart_rate": 1, "ppg": 2, "accelerometer": 4}.items():
        all_of_it = np.concatenate([np.empty((0, columns), "i8"), *parts[name]])
        _, first = np.unique(all_of_it[:, 0], return_index=True)
        joined[name] = all_of_it[first]
    return joined


def cut(samples, start):
    """One window with a sample every 40 ms, or None if a part of it is missing."""
    t = start + np.arange(SAMPLES) * STEP
    a = np.searchsorted(samples[:, 0], t[0], "right") - 1
    b = np.searchsorted(samples[:, 0], t[-1], "left")
    if a < 0 or b >= len(samples) or np.diff(samples[a : b + 1, 0]).max() > GAP:
        return None
    near = samples[a : b + 1]
    return np.stack([np.interp(t, near[:, 0], column) for column in near[:, 1:].T])


def prepare(x):
    """As the authors do: takes out the slope, smooths a little, and makes all signals equally big.

    Also returns the average and the size of each channel, because the model no longer sees them: how
    the arm lay, and how strongly it moved.
    """
    x = x.astype("f8")
    average = x.mean(1)
    t = np.arange(x.shape[1]) - (x.shape[1] - 1) / 2
    x = x - average[:, None] - np.outer(x @ t / (t @ t), t)
    reach = np.arange(-2, 3)
    kernel = np.exp(-((reach / 0.5) ** 2) / 2)
    padded = np.pad(x, ((0, 0), (2, 2)), "symmetric")
    x = np.stack([np.convolve(row, kernel / kernel.sum(), "valid") for row in padded])
    size = np.abs(x).mean(1)
    return (x / np.maximum(size, 1e-6)[:, None]).astype("f4"), average.astype("f4"), size.astype("f4")


def windows(files, start, end):
    """Yields (time, signal, average, size) for each minute from start to end that the watch was worn."""
    day = join(files)
    pulse = np.unique(day["heart_rate"][:, 0] // MINUTE)
    worn = np.unique(pulse[:, None] + np.arange(-NEAR, NEAR + 1))
    for minute in worn[(worn * MINUTE >= start) & (worn * MINUTE < end)]:
        for offset in STARTS:
            at = int(minute) * MINUTE + offset
            light, movement = cut(day["ppg"], at), cut(day["accelerometer"], at)
            if light is not None and movement is not None:
                yield at, *prepare(np.concatenate((light, movement)))
                break
