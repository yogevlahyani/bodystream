"""Trains the pose model and measures it on people it never saw.
python3 train.py all.npz model.pt MINUTES"""
import sys, time, math
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F

LATE = 8            # The answer comes 8 samples (0.32 s) late, so the model can look a little ahead.
WINDOW = 150        # 6 seconds
PARENTS = [-1, 0, 1, 2, 3, 0, 5, 6, 7, 0, 9, 10, 11, 12, 13, 11, 15, 16, 17, 11, 19, 20, 21]
GROUPS = {"watch arm": [17, 18], "other arm": [21, 22], "legs": [2, 3, 6, 7], "head and trunk": [10, 11, 12, 13, 14, 16, 20]}
TEST = {"13", "16", "35", "69", "75", "77", "79", "86", "91", "105", "111", "114", "124", "143"}

def full(two):
    """Two learned columns to a clean rotation matrix."""
    a = F.normalize(two[..., 0], dim=-1)
    b = F.normalize(two[..., 1] - (a * two[..., 1]).sum(-1, keepdim=True) * a, dim=-1)
    return torch.stack([a, b, torch.cross(a, b, dim=-1)], -1)

def joints(turns, rest):
    """Where every joint is, from the hips, for turns measured from the T-pose."""
    out = [torch.zeros_like(turns[..., 0, :, 0])]
    for j in range(1, 23):
        p = PARENTS[j]
        out.append(out[p] + (turns[..., p, :, :] @ (rest[j] - rest[p])))
    return torch.stack(out, -2)

class Poser(nn.Module):
    def __init__(self, size=320):
        super().__init__()
        self.inp = nn.Linear(2 * 12 + 1, size)       # Two samples at a time, which halves the work.
        self.rnn = nn.GRU(size, size, 2, batch_first=True, dropout=0.15)
        self.out = nn.Linear(size, 2 * 23 * 6)
        self.register_buffer("mean", torch.zeros(23, 3, 2)); self.register_buffer("rest", torch.zeros(23, 3))
        self.register_buffer("scale", torch.tensor([9.81] * 3 + [3.0] * 3))
    def forward(self, watch, phone, has):
        x = torch.cat([watch / self.scale, phone / self.scale * has], -1)
        b, n, _ = x.shape
        if n % 2: x = torch.cat([x, x[:, -1:]], 1); has = torch.cat([has, has[:, -1:]], 1)
        h, _ = self.rnn(F.relu(self.inp(torch.cat([x.reshape(b, -1, 24), has[:, ::2]], -1))))
        return self.mean + self.out(h).view(b, -1, 23, 3, 2)[:, :n]

def small_turns(n, degrees):
    v = torch.randn(n, 3) * math.radians(degrees)
    k = torch.zeros(n, 3, 3); k[:, 0, 1], k[:, 0, 2], k[:, 1, 2] = -v[:, 2], v[:, 1], -v[:, 0]
    return torch.matrix_exp(k - k.transpose(1, 2))

def worn(x, m):     # The same sensor, turned on the body.
    return torch.cat([x[..., :3] @ m, x[..., 3:] @ m], -1)

POCKET = torch.stack([torch.diag(torch.tensor(d)) for d in ([1., 1, 1], [-1., 1, -1], [-1., -1, 1], [1., -1, -1])])  # Which way up and round.

def split(names):
    person = np.array([n.split("_")[0].lstrip("0") for n in names])
    return np.array([p in TEST for p in person])

def measure(model, X, Y, starts, lengths, rest, phone, take=None):
    """Average distance in cm for each recording, by part of the body."""
    model.eval(); rows = []
    with torch.no_grad():
        for s, n in zip(starts, lengths):
            x, y = X[s:s + n], full(Y[s:s + n])
            true = joints(y, rest)
            if take is None:
                has = torch.full((1, n, 1), float(phone))
                got = full(model(x[None, :, :6], x[None, :, 6:12], has))[0]
                got, truth = got[LATE:], true[:n - LATE]
            else: got, truth = full(take)[None].expand(n, -1, -1, -1), true
            d = (joints(got, rest) - truth).norm(dim=-1) * 100
            rows.append([n, d[:, 1:].mean()] + [d[:, g].mean() for g in GROUPS.values()])
    model.train()
    rows = np.array(rows, float)
    return (rows[:, 1:] * rows[:, :1]).sum(0) / rows[:, 0].sum()

if __name__ == "__main__":
    torch.manual_seed(1); np.random.seed(1)
    d = np.load(sys.argv[1]); X, Y = torch.from_numpy(d["x"]), torch.from_numpy(d["y"])
    lengths = d["lengths"]; starts = np.concatenate([[0], np.cumsum(lengths)[:-1]])
    test = split(d["names"]); rest = torch.from_numpy(d["rest"].mean(0))
    print("train", (~test).sum(), "test", test.sum(), "recordings; hours", lengths[~test].sum() / 90000, lengths[test].sum() / 90000)
    model = Poser(); model.rest[:] = rest
    keep = np.repeat(~test, lengths); model.mean[:] = Y[keep].mean(0)
    ti = np.where(~test & (lengths > WINDOW + LATE))[0]
    weight = torch.tensor((lengths[ti] - WINDOW).astype(float) ** 0.7)
    # People sit far more than CMU's recordings do, so sitting and bending come up six times as often.
    low = (Y[:, 1, 1, 1] + Y[:, 5, 1, 1]) / 2 < 0.64
    weight *= torch.tensor([1 + 5 * float(low[starts[i]:starts[i] + lengths[i]].float().mean()) for i in ti])
    quick = np.where(test)[0][::9]
    everyone = np.where(test)[0]
    base = measure(model, X, Y, starts[everyone], lengths[everyone], rest, False, take=model.mean)
    print("always the same average pose:", base.round(1), flush=True)
    opt = torch.optim.AdamW(model.parameters(), 1.5e-3, weight_decay=1e-4)
    end = float(sys.argv[3]) * 60; t0 = time.time(); step = 0; seen = 0.0
    B = 96
    while time.time() - t0 < end:
        lr = 1.5e-3 * 0.5 * (1 + math.cos(math.pi * (time.time() - t0) / end)) + 1e-5
        for g in opt.param_groups: g["lr"] = lr
        rec = ti[torch.multinomial(weight, B, True).numpy()]
        s = starts[rec] + (np.random.rand(B) * (lengths[rec] - WINDOW - LATE)).astype(int)
        pick = torch.from_numpy(s[:, None] + np.arange(WINDOW + LATE)[None])
        x, y = X[pick], Y[pick]
        other = torch.rand(B) < 0.5
        phone = torch.where(other[:, None, None], x[..., 12:18], x[..., 6:12])
        phone = worn(phone, POCKET[torch.randint(4, (B,))] @ small_turns(B, 12))
        watch = worn(x[..., :6], small_turns(B, 8))
        noise = torch.tensor([0.15] * 3 + [0.03] * 3)
        watch = watch + torch.randn_like(watch) * noise; phone = phone + torch.randn_like(phone) * noise
        # The watch's gyroscope goes quiet while the watch sleeps, so the model learns to do without.
        watch = torch.cat([watch[..., :3], watch[..., 3:] * (torch.rand(B, 1, 1) > 0.25)], -1)
        has = (torch.rand(B, 1, 1) < 0.5).float().expand(-1, WINDOW + LATE, 1)
        got = full(model(watch, phone, has))[:, LATE:]
        true = full(y)[:, :WINDOW]
        near = slice(25, None)      # The first second is warming up.
        jg, jt = joints(got, rest)[:, near], joints(true, rest)[:, near]
        loss = (got - true)[:, near].abs().mean() + 2.5 * (jg - jt).norm(dim=-1).mean() \
            + 0.5 * ((jg[:, 1:] - jg[:, :-1]) - (jt[:, 1:] - jt[:, :-1])).norm(dim=-1).mean()
        opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(model.parameters(), 1.0); opt.step()
        step += 1; seen = 0.98 * seen + 0.02 * loss.item()
        if step % 500 == 0:
            a, b = (measure(model, X, Y, starts[quick], lengths[quick], rest, p) for p in (False, True))
            print(f"{(time.time()-t0)/60:.1f} min step {step} loss {seen:.4f} watch {a.round(1)} with phone {b.round(1)}", flush=True)
            torch.save(model.state_dict(), sys.argv[2])
    torch.save(model.state_dict(), sys.argv[2])
    print("parts:", ["all"] + list(GROUPS))
    for p, name in ((False, "watch only"), (True, "watch and phone")):
        print(name, measure(model, X, Y, starts[everyone], lengths[everyone], rest, p).round(1))
