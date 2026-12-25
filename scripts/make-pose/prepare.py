"""Turns CMU's motion recordings (BVH) into training data: what a watch and a phone would have
measured, and how the body really stood.   python3 prepare.py path/to/cmu-mocap/data out.npz"""
import sys, glob, os
from multiprocessing import Pool
import numpy as np
from scipy.spatial.transform import Rotation as R
from scipy.signal import butter, sosfiltfilt

HZ, OUT_HZ = 100, 25          # Movement is computed at 100 Hz, then kept at the watch's 25 Hz.
UNIT = 0.0254 / 0.45          # CMU's lengths to metres.
JOINTS = ("Hips LeftUpLeg LeftLeg LeftFoot LeftToeBase RightUpLeg RightLeg RightFoot RightToeBase "
          "LowerBack Spine Spine1 Neck Neck1 Head LeftShoulder LeftArm LeftForeArm LeftHand "
          "RightShoulder RightArm RightForeArm RightHand").split()
G = 9.81

def read(path):
    names, parents, offsets, stack, chans = [], [], [], [], 0
    order = []
    with open(path) as f:
        for line in f:
            w = line.split()
            if not w: continue
            if w[0] in ("ROOT", "JOINT"):
                names.append(w[1]); parents.append(stack[-1] if stack else -1); offsets.append(None); cur = len(names) - 1
            elif w[0] == "End": cur = None
            elif w[0] == "{": stack.append(cur if cur is not None else -9)
            elif w[0] == "}": stack.pop()
            elif w[0] == "OFFSET":
                if stack[-1] != -9: offsets[stack[-1]] = [float(x) for x in w[1:]]
            elif w[0] == "CHANNELS": order.append((stack[-1], int(w[1]), w[2:]))
            elif w[0] == "Frame" and w[1] == "Time:": dt = float(w[2]); break
        data = np.array(f.read().split(), np.float64)
    total = sum(n for _, n, _ in order)
    data = data.reshape(-1, total)
    at, rot, pos = 0, [None] * len(names), None
    for j, n, c in order:
        block = data[:, at:at + n]; at += n
        if n == 6: pos, block, c = block[:, :3], block[:, 3:], c[3:]
        rot[j] = R.from_euler("".join(x[0] for x in c), block, degrees=True)
    return names, parents, np.array(offsets) * UNIT, rot, pos * UNIT, dt

def lowpass(x, hz, cut):
    return sosfiltfilt(butter(2, cut, fs=hz, output="sos"), x, axis=0)

def heading(q):
    """The turn about the vertical, as a rotation."""
    q = q.as_quat(); out = np.zeros_like(q); out[:, 1], out[:, 3] = q[:, 1], q[:, 3]
    small = np.linalg.norm(out, axis=1) < 1e-6; out[small] = [0, 0, 0, 1]
    return R.from_quat(out)

def sensor(turn, place, grav=np.array([0, G, 0])):
    """What an accelerometer (m/s2, with gravity) and a gyroscope (rad/s) there would read."""
    acc = np.gradient(np.gradient(place, 1 / HZ, axis=0), 1 / HZ, axis=0)
    acc = turn.inv().apply(lowpass(acc, HZ, 10) + grav)
    step = (turn[:-1].inv() * turn[1:]).as_rotvec() * HZ
    gyro = lowpass(np.concatenate([step, step[-1:]]), HZ, 10)
    return np.concatenate([acc, gyro], 1)

FLIP = np.array([-1.0, 1, 1])   # Left and right swapped.
def mirror(turn):               # R -> M R M
    m = turn.as_matrix() * FLIP[None, :, None] * FLIP[None, None, :]
    return R.from_matrix(m)
SWAP = [JOINTS.index(n.replace("Left", "#").replace("Right", "Left").replace("#", "Right")) for n in JOINTS]

def work(path):
    try:
        names, parents, off, rot, pos, dt = read(path)
    except Exception as e:
        return None
    n = len(pos)
    if n < 121 * 1.5: return None
    glob_, place = {}, {}
    for j, name in enumerate(names):
        p = parents[j]
        if p < 0: glob_[j], place[j] = rot[j], pos
        else:
            glob_[j] = glob_[p] * rot[j]
            place[j] = place[p] + glob_[p].apply(off[j])
    idx = [names.index(x) for x in JOINTS]
    rest = {j: glob_[j][0] for j in idx}                       # Frame 0 is a T-pose.
    rest_place = np.array([place[j][0] - place[idx[0]][0] for j in idx])
    t_old = np.arange(1, n) * dt
    t_new = np.arange(t_old[0], t_old[-1], 1 / HZ)
    from scipy.spatial.transform import Slerp
    turns = [Slerp(t_old, glob_[j][1:] * rest[j].inv())(t_new) for j in idx]
    at = lambda j: lowpass(np.stack([np.interp(t_new, t_old, place[idx[j]][1:, k]) for k in range(3)], 1), HZ, 12)
    spots = {k: at(JOINTS.index(k)) for k in ("LeftHand", "RightHand", "LeftForeArm", "RightForeArm", "LeftUpLeg", "LeftLeg", "RightUpLeg", "RightLeg")}
    # A watch on a left wrist, in the T-pose: x to the hand, y (12 o'clock) to the back, z up.
    watch = R.from_matrix(np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]]).astype(float))
    results = []
    for side in (0, 1):
        s, o = ("Left", "Right") if side == 0 else ("Right", "Left")
        t = turns if side == 0 else [mirror(turns[SWAP[j]]) for j in range(len(JOINTS))]
        f = np.ones(3) if side == 0 else FLIP
        L = JOINTS.index("LeftHand")
        wrist = t[L] * watch
        up = t[L].apply([0, 0.03, 0])
        w = sensor(wrist, spots[s + "Hand"] * f + up)
        # A phone in the pocket of either thigh, screen out, top up. Training turns it further.
        phones = []
        for leg, sign in ((s, 1), (o, -1)):
            hip, knee = spots[leg + "UpLeg"] * f, spots[leg + "Leg"] * f
            q = t[JOINTS.index("LeftUpLeg" if sign == 1 else "RightUpLeg")]
            phones.append(sensor(q, hip + 0.35 * (knee - hip) + q.apply([0.03 * sign, 0, 0.08])))
        face = heading(t[0]).inv()
        every = slice(None, None, HZ // OUT_HZ)
        pose = np.stack([(face * q).as_matrix()[every][:, :, :2] for q in t], 1)   # Two columns say it all.
        rp = rest_place if side == 0 else rest_place[SWAP] * FLIP
        results.append((np.concatenate([w] + phones, 1)[every].astype(np.float32), pose.astype(np.float32), rp.astype(np.float32)))
    return os.path.basename(path)[:-4], results

if __name__ == "__main__":
    files = sorted(glob.glob(sys.argv[1] + "/**/*.bvh", recursive=True))
    if len(sys.argv) > 3: files = files[:: int(sys.argv[3])]
    names, xs, ys, rests, lengths = [], [], [], [], []
    with Pool(4) as pool:
        for r in pool.imap(work, files, chunksize=8):
            if r is None: continue
            for x, y, rp in r[1]:
                names.append(r[0]); xs.append(x); ys.append(y); rests.append(rp); lengths.append(len(x))
    np.savez(sys.argv[2], names=names, x=np.concatenate(xs), y=np.concatenate(ys), rest=np.array(rests), lengths=lengths)
    print(len(names), sum(lengths) / OUT_HZ / 3600 / 2, "hours before mirroring")
