"""Makes one row a minute from https://physionet.org/content/sleep-accel/1.0.0/"""
import sys
from multiprocessing import Pool
from pathlib import Path

import numpy as np
import pandas as pd

data = Path(sys.argv[1])


def person(name):
    labels = np.loadtxt(data / f"labels/{name}_labeled_sleep.txt")
    heart = np.loadtxt(data / f"heart_rate/{name}_heartrate.txt", delimiter=",")
    motion = pd.read_csv(data / f"motion/{name}_acceleration.txt", sep=" ", header=None).values
    end = labels[-1, 0] + 30
    force = 1000 * np.linalg.norm(motion[:, 1:], axis=1)
    minute_of = motion[:, 0] // 60
    rows = []
    for minute in range(int(end // 60)):
        beats = heart[heart[:, 0] // 60 == minute, 1]
        moved = force[minute_of == minute]
        stages = labels[labels[:, 0] // 60 == minute, 1]
        known = len(stages) == 2 and stages.min() >= 0
        rows.append(
            (
                int(name),
                minute,
                *((beats.mean(), beats.min(), beats.max()) if len(beats) else [np.nan] * 3),
                moved.std() if len(moved) > 200 else np.nan,
                (stages == 5).any() if known else np.nan,
                (stages == 0).any() if known else np.nan,
            )
        )
    return rows


if __name__ == "__main__":
    names = sorted(file.name.split("_")[0] for file in (data / "labels").glob("*.txt"))
    with Pool() as pool:
        rows = sum(pool.map(person, names), [])
    columns = ["person", "minute", "heart", "low", "high", "movement", "rem", "awake"]
    pd.DataFrame(rows, columns=columns).to_csv(sys.argv[2], index=False)
