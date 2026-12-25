"""Packs the trained model for the page.
python3 export.py all.npz model.pt path/to/anny ../../apps/api/public/body ../../apps/api/test/fixtures"""
import json, struct, sys
from pathlib import Path
import numpy as np, torch
from train import LATE, PARENTS, Poser, full

data, weights, anny, out, fixtures = np.load(sys.argv[1]), sys.argv[2], Path(sys.argv[3]), Path(sys.argv[4]), Path(sys.argv[5])
JOINTS = ("Hips LeftUpLeg LeftLeg LeftFoot LeftToeBase RightUpLeg RightLeg RightFoot RightToeBase "
          "LowerBack Spine Spine1 Neck Neck1 Head LeftShoulder LeftArm LeftForeArm LeftHand "
          "RightShoulder RightArm RightForeArm RightHand").split()
model = Poser(); model.load_state_dict(torch.load(weights, weights_only=True)); model.eval()

# --- The model, in bytes instead of floats: each row of a table has its own scale. -----------------
tables, blob = [], b""
state = model.state_dict()
for name in ("inp.weight", "rnn.weight_ih_l0", "rnn.weight_hh_l0", "rnn.weight_ih_l1", "rnn.weight_hh_l1", "out.weight"):
    w = state[name].numpy(); scale = abs(w).max(1) / 127
    small = np.round(w / scale[:, None]).astype("i1")
    state[name].copy_(torch.from_numpy(small * scale[:, None]))      # What is checked is what the page has.
    tables.append({"name": name, "rows": w.shape[0], "columns": w.shape[1]})
    blob += scale.astype("<f4").tobytes() + small.tobytes() + b"\0" * (-small.size % 4)
bias = lambda n: [float(f"{x:.6g}") for x in state[n].flatten().tolist()]
head = {"size": 320, "late": LATE, "joints": JOINTS, "parents": PARENTS, "tables": tables,
        "bias": {n: bias(n) for n in ("inp.bias", "rnn.bias_ih_l0", "rnn.bias_hh_l0", "rnn.bias_ih_l1", "rnn.bias_hh_l1", "out.bias")},
        "scale": bias("scale"), "mean": bias("mean"), "rest": np.round(state["rest"].numpy(), 4).tolist()}
text = json.dumps(head, separators=(",", ":")).encode(); text += b" " * (-len(text) % 4)
(out / "pose.bin").write_bytes(struct.pack("<I", len(text)) + text + blob)

# --- Which bones move each point of MakeHuman's skin: four bones, then how much each. ---------------
HOME = {"LHipJoint": "Hips", "RHipJoint": "Hips", "LThumb": "LeftHand", "LeftFingerBase": "LeftHand", "LeftHandFinger1": "LeftHand",
        "RThumb": "RightHand", "RightFingerBase": "RightHand", "RightHandFinger1": "RightHand",
        "LeftToeBase": "LeftFoot", "RightToeBase": "RightFoot"}
rig = json.loads((anny / "src/anny/data/mpfb2/rigs/standard/weights.cmu_mb.json").read_text()); rig = rig.get("weights", rig)
W = np.zeros((13_380, 23))
for bone, points in rig.items():
    for i, share in points:
        if int(i) < len(W): W[int(i), JOINTS.index(HOME.get(bone, bone))] += share
W[W.sum(1) < 1e-6, 0] = 1
bones = np.argsort(-W, 1)[:, :4]; share = np.take_along_axis(W, bones, 1); share /= share.sum(1, keepdims=True)
(out / "skin.bin").write_bytes(np.concatenate([bones, np.round(share * 255)], 1).astype("u1").tobytes())

# --- Three pieces of recordings the model never saw: what the page plays with ?demo. ----------------
names, lengths = data["names"], data["lengths"]; starts = np.concatenate([[0], np.cumsum(lengths)[:-1]])
pieces = []
for name, mirrored, first, count in (("91_10", 0, 100, 250), ("13_20", 1, 40, 200), ("13_03", 0, 60, 260)):
    s = starts[np.where(names == name)[0][mirrored]] + first
    pieces.append(data["x"][s:s + count, :6])
x = np.concatenate(pieces)
raw = np.concatenate([np.round(x[:, :3] / 9.81 * 4096), np.round(x[:, 3:] * 1000)], 1).astype(int)
(out / "sample.json").write_text(json.dumps(raw.tolist(), separators=(",", ":")))

# What the page's own arithmetic has to give for it.
back = torch.from_numpy(np.concatenate([raw[:, :3] / 4096 * 9.81, raw[:, 3:] / 1000], 1).astype("f4"))[None]
with torch.no_grad():
    turns = model(back, torch.zeros(1, len(raw), 6), torch.zeros(1, len(raw), 1))[0]
at = list(range(5, len(raw), 60))
fixtures.mkdir(exist_ok=True)
(fixtures / "pose.json").write_text(json.dumps({"at": at, "columns": [[round(v, 4) for v in turns[i].flatten().tolist()] for i in at]}, separators=(",", ":")))

# Does the packing cost anything?
from train import joints, split
X, Y = torch.from_numpy(data["x"]), torch.from_numpy(data["y"]); e = n = 0
with torch.no_grad():
    for i in np.where(split(names))[0][::4]:
        s, l = starts[i], lengths[i]
        t = full(model(X[None, s:s + l, :6], torch.zeros(1, l, 6), torch.zeros(1, l, 1)))[0, LATE:]
        d = (joints(t, model.rest) - joints(full(Y[s:s + l])[:l - LATE], model.rest)).norm(dim=-1)[:, 1:] * 100
        e += d.mean(1).sum().item(); n += len(d)
print("packed model, watch only:", round(e / n, 2), "cm")
