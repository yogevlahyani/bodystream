"""How good is it, by kind of movement, on people the model never saw.  python3 check.py all.npz model.pt index.txt"""
import sys, re
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from train import *
d = np.load(sys.argv[1]); X, Y = torch.from_numpy(d["x"]), torch.from_numpy(d["y"])
lengths = d["lengths"]; starts = np.concatenate([[0], np.cumsum(lengths)[:-1]]); names = d["names"]; test = split(names)
model = Poser(); model.load_state_dict(torch.load(sys.argv[2], weights_only=True)); model.eval(); rest = model.rest
what = dict(re.findall(r"^(\d+_\d+)\s+(.+)$", open(sys.argv[3], errors="ignore").read(), re.M))
up = torch.tensor([0., 1, 0])
down = lambda t, j: torch.rad2deg(torch.acos((t[..., j, :, :] @ up)[..., 1].clamp(-1, 1)))   # degrees from upright
def posture(t):
    legs, trunk = (down(t, 1) + down(t, 5)) / 2, down(t, 0)
    return torch.where(trunk > 60, 2, torch.where(legs > 50, 1, 0))      # 0 upright, 1 sitting or squatting, 2 lying or bent
kinds = {"walking": r"walk", "running, jumping": r"run|jog|jump|hop", "sitting down, stools": r"\bsit|stool|chair", "everyday": None}
rows = {}
conf = {p: np.zeros((3, 3)) for p in (0, 1)}
swing = {0: [], 1: []}
with torch.no_grad():
    for i in np.where(test)[0]:
        s, n = starts[i], lengths[i]
        if n < 60: continue
        x, y = X[s:s+n], full(Y[s:s+n])[: n - LATE]; true = joints(y, rest)
        text = what.get(str(names[i]), "").lower()
        kind = next((k for k, r in kinds.items() if r and re.search(r, text)), "other")
        base = (joints(full(model.mean)[None], rest) - true).norm(dim=-1) * 100
        for p in (0, 1):
            t = full(model(x[None, :, :6], x[None, :, 6:12], torch.full((1, n, 1), float(p))))[0][LATE:]
            e = (joints(t, rest) - true).norm(dim=-1) * 100
            for k in (kind, "everything"):
                r = rows.setdefault(k, np.zeros(11)); 
                part = lambda e: np.array([e[:, 1:].mean(), e[:, GROUPS["watch arm"]].mean(), e[:, GROUPS["legs"]].mean()]) * len(e)
                r[1 + 3 * p: 4 + 3 * p] += part(e)
                if p == 0: r[0] += len(e); r[7:10] += part(base)
            np.add.at(conf[p], (posture(y).numpy(), posture(t).numpy()), 1)
            if kind == "walking":
                a, b = (q[:, 1, 2, 1] - q[:, 5, 2, 1] for q in (y, t))
                if a.std() > .1: swing[p].append(float(np.corrcoef(a[25:], b[25:])[0, 1]))
print("cm: all / watch arm / legs        watch only          with phone          standing still")
for k, r in rows.items(): print(f"{k:22} {r[0]/90000*1:5.2f} h ", (r[1:4]/r[0]).round(1), (r[4:7]/r[0]).round(1), (r[7:10]/r[0]).round(1))
for p in (0, 1): c = conf[p]; print("posture right, with phone" if p else "posture right, watch only", (c.diagonal() / c.sum(1)).round(2), c.sum(1) / 90000)
with torch.no_grad():
    e, m = 0, 0
    for i in np.where(test)[0]:
        s, n = starts[i], lengths[i]
        if n < 60: continue
        x = X[s:s+n].clone(); x[:, 3:6] = 0
        t = full(model(x[None, :, :6], x[None, :, 6:12], torch.zeros(1, n, 1)))[0][LATE:]
        e += (joints(t, rest) - joints(full(Y[s:s+n])[:n-LATE], rest)).norm(dim=-1)[:, 1:].mean(1).sum().item() * 100; m += n - LATE
    print("watch only, gyroscope silent, everything:", round(e / m, 1), "cm")
for p in (0, 1): print("legs in step while walking (1 = perfect)", np.median(swing[p]).round(2), len(swing[p]))
