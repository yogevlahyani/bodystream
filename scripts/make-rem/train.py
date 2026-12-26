"""Checks the guess on people it never saw, then trains on everybody and writes the model."""
import json
import sys

import numpy as np
import pandas as pd
from features import features
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import GroupKFold

LISTEN, SOUND = 120, 150
# As in player.ts
START, GO_ON, LONGEST, REST, STILL, NIGHT = 0.5, 0.35, 15, 5, 5, 90


def model(seed=0):
    return HistGradientBoostingClassifier(
        max_depth=3,
        learning_rate=0.05,
        max_iter=120,
        min_samples_leaf=60,
        l2_regularization=5,
        max_features=0.5,
        random_state=seed,
    )


def play(minutes, chance, moved):
    """Which minutes have sound."""
    on, row, since, before = False, 0, 0, SOUND
    sound = np.zeros(len(minutes), bool)
    for i, at in enumerate(minutes):
        sound[i] = on
        if moved[i]:
            on, row, before = False, 0, max(before, at + STILL)
            continue
        row = row + 1 if chance[i] >= START else 0
        if on:
            if at - since >= LONGEST or sound.sum() >= NIGHT or not chance[i] >= GO_ON:
                on, before = False, max(before, at + REST)
        elif row >= 2 and at >= before and sound.sum() < NIGHT:
            on, since = True, at
    return sound


rows = pd.read_csv(sys.argv[1])
people = [
    night[night.minute >= LISTEN].reset_index(drop=True)
    for _, night in rows.groupby("person")
    # One watch gave almost nothing.
    if night.heart.notna().mean() > 0.7 and night.movement.notna().mean() > 0.7
]
inputs = np.vstack([features(*(n[c].values for c in ("heart", "low", "high", "movement"))) for n in people])
night = pd.concat(people, ignore_index=True)
who = np.repeat(range(len(people)), [len(n) for n in people])
seen = np.isfinite(inputs[:, 0])
good = seen & night.rem.notna().values & (night.minute >= LISTEN + 10).values
answer = night.rem.fillna(0).values.astype(int)

chance = np.zeros(len(answer))
for train, test in GroupKFold(10).split(inputs, answer, who):
    train = train[good[train]]
    for seed in range(3):
        chance[test] += model(seed).fit(inputs[train], answer[train]).predict_proba(inputs[test])[:, 1] / 3
chance[~seen] = np.nan

late = good & (night.minute >= SOUND).values
sound = np.concatenate(
    [play(n.minute.values, chance[who == i], n.movement.values > 20) for i, n in enumerate(people)]
)
heard, dream = sound & late, late & (answer == 1)
each = [((heard & dream)[who == i].sum(), heard[who == i].sum()) for i in range(len(people))]
draws = [np.sum([each[i] for i in np.random.default_rng(s).integers(0, len(each), len(each))], axis=0) for s in range(2000)]
low, high = np.percentile([a / b for a, b in draws], [2.5, 97.5])
print(f"{len(people)} people, {dream.sum() / late.sum():.0%} of the minutes are dream sleep")
print(f"AUC {roc_auc_score(answer[late], chance[late]):.2f}")
print(f"with sound: {heard.sum() / len(people):.0f} minutes a night")
print(f"of these in dream sleep: {(heard & dream).sum() / heard.sum():.0%} ({low:.0%} to {high:.0%})")
print(f"of these awake: {(heard & (night.awake == 1).values).sum() / heard.sum():.0%}")
print(f"dream sleep that gets sound: {(heard & dream).sum() / dream.sum():.0%}")
print(f"nights with 10 minutes or more of it: {sum(a >= 10 for a, _ in each)} of {len(each)}")

final = model().fit(inputs[good], answer[good])
trees = [
    [
        round(float(n["value"]), 5)
        if n["is_leaf"]
        else [int(n["feature_idx"]), round(float(n["num_threshold"]), 8), int(n["left"]), int(n["right"]), int(n["missing_go_to_left"])]
        for n in step[0].nodes
    ]
    for step in final._predictors
]
with open(sys.argv[2], "w") as file:
    json.dump({"base": round(float(np.ravel(final._baseline_prediction)[0]), 6), "trees": trees}, file, separators=(",", ":"))

# Made-up minutes with their answers, so that a test can compare the page's own code with this.
random = np.random.default_rng(1)
heart = 55 + np.cumsum(random.normal(0, 1, 260)) * 0.6
movement = np.where(random.random(260) < 0.1, 60, 1.5) * random.uniform(0.7, 2, 260)
low, high = heart - random.uniform(1, 4, 260), heart + random.uniform(1, 9, 260)
heart[40:43] = low[40:43] = high[40:43] = np.nan
movement[41:42] = np.nan
made = features(heart, low, high, movement)
with open(sys.argv[3], "w") as file:
    clean = lambda values, digits: [None if np.isnan(v) else round(float(v), digits) for v in values]
    json.dump(
        {
            "minutes": [clean(row, 9) for row in np.c_[heart, low, high, movement]],
            "features": {str(i): clean(made[i], 6) for i in (3, 4, 20, 41, 100, 199, 259)},
            "chance": {str(i): round(float(final.predict_proba(made[i : i + 1])[0, 1]), 5) for i in (20, 100, 199, 259)},
        },
        file,
        separators=(",", ":"),
    )
