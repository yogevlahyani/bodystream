"""Makes the files in apps/api/public/body from open models. Needs numpy, node and meshoptimizer.

  git clone https://github.com/naver/anny                       # MakeHuman's body, CC0
  git clone https://github.com/hubmapconsortium/ccf-releases    # HuBMAP's organs, CC BY 4.0
  cd scripts/make-body && npm install --no-save meshoptimizer@1.3.0
  python3 make.py path/to/anny path/to/ccf-releases ../../apps/api/public/body
"""

import gzip
import json
import re
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
MAKEHUMAN = Path(sys.argv[1]) / "src/anny/data/mpfb2"
ORGANS = Path(sys.argv[2]) / "v1.2/models"
OUT = Path(sys.argv[3]).resolve()

# --- The body -------------------------------------------------------------------------------------

SKIN = 13_380  # MakeHuman's first vertices are the skin. The rest are helpers.
LEVELS = ("min", "average", "max")
SIDE_JOINTS = ("scapula", "shoulder", "elbow", "hand", "finger-3-1", "upper-leg", "knee", "ankle", "foot-1")
JOINTS = ["pelvis", "spine-4", "spine-3", "spine-2", "spine-1", "neck", "head", "head-2"]
JOINTS += [f"{side}-{name}" for side in "lr" for name in SIDE_JOINTS]
FOREARM = ("lowerarm", "wrist", "finger", "metacarpal")

groups = json.loads((MAKEHUMAN / "mesh_metadata/basemesh_vertex_groups.json").read_text())
weights = json.loads((MAKEHUMAN / "rigs/standard/weights.default.json").read_text())
weights = weights.get("weights", weights)


def read_mesh():
    points, faces, group = [], [], None
    for line in (MAKEHUMAN / "3dobjs/base.obj").open():
        kind, *rest = line.split() or [""]
        if kind == "v":
            points.append([float(x) / 10 for x in rest[:3]])  # Decimetres.
        elif kind == "g":
            group = rest[0]
        elif kind == "f" and group == "body":
            face = [int(corner.split("/")[0]) - 1 for corner in rest]
            faces += [face[:3]] + ([[face[0], face[2], face[3]]] if len(face) == 4 else [])
    return np.array(points), np.array(faces)


points, faces = read_mesh()


def target(name):
    """One of MakeHuman's shape changes: how far each vertex moves."""
    moved = np.zeros_like(points)
    for line in gzip.open(MAKEHUMAN / f"targets/macrodetails/{name}.target.gz", "rt"):
        if line.strip() and line[0] != "#":
            index, *by = line.split()
            moved[int(index)] = [float(x) / 10 for x in by[:3]]
    return moved


def joint(body, name):
    first, last = groups[f"joint-{name}"][0]
    return body[first : last + 1].mean(0)


def litres(body):
    a, b, c = (body[faces[:, i]] for i in range(3))
    return np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6 * 1_000


def around(body, height, widest):
    """Centimetres around the body at a height, as a tape would measure it."""
    corners = body[faces]
    found = []
    for i, j in ((0, 1), (1, 2), (2, 0)):
        p, q = corners[:, i], corners[:, j]
        cut = (p[:, 1] - height) * (q[:, 1] - height) < 0
        share = ((height - p[cut, 1]) / (q[cut, 1] - p[cut, 1]))[:, None]
        found.append(p[cut] + share * (q[cut] - p[cut]))
    found = np.concatenate(found)
    flat = sorted(map(tuple, found[abs(found[:, 0]) < widest][:, [0, 2]]))

    def turns_left(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) > (b[1] - a[1]) * (c[0] - a[0])

    def half(ordered):
        hull = []
        for p in ordered:
            while len(hull) > 1 and not turns_left(hull[-2], hull[-1], p):
                hull.pop()
            hull.append(p)
        return hull[:-1]

    hull = np.array(half(flat) + half(flat[::-1]))
    return np.linalg.norm(hull - np.roll(hull, 1, 0), axis=1).sum() * 100


def body_fat(body, sex):
    """The US Navy's formula, from neck, waist and hips."""
    neck, head, pelvis, spine = (joint(body, name)[1] for name in ("neck", "head", "pelvis", "spine-2"))
    height = np.log10(np.ptp(body[:SKIN, 1]) * 100)
    neck = min(around(body, y, 0.12) for y in np.linspace(neck, head, 8)[1:])
    if sex == "male":
        waist = around(body, pelvis + 0.55 * (spine - pelvis), 0.28)
        fat = 495 / (1.0324 - 0.19077 * np.log10(waist - neck) + 0.15456 * height) - 450
    else:
        waist = min(around(body, y, 0.25) for y in np.linspace(pelvis + 0.05, spine + 0.1, 14))
        hips = max(around(body, y, 0.28) for y in np.linspace(pelvis - 0.08, pelvis + 0.06, 10))
        fat = 495 / (1.29579 - 0.35004 * np.log10(waist + hips - neck) + 0.221 * height) - 450
    return float(np.clip(fat, 3, 60))


def part(side, bones):
    """How much each vertex belongs to these bones."""
    total = np.zeros(len(points))
    for bone, list_ in weights.items():
        if bone.endswith("." + side) and bone.split(".")[0].rstrip("0123456789-") in bones:
            for index, weight in list_:
                total[int(index)] += weight
    return np.clip(total, 0, 1)


arms = {side: part(side, ("upperarm", *FOREARM)) for side in "LR"}
for side, arm in arms.items():
    # The helpers that mark the joints have no weights. Those of the arm move with it whole.
    for name in ("elbow", "hand", "finger-3-1"):
        first, last = groups[f"joint-{side.lower()}-{name}"][0]
        arm[first : last + 1] = 1


def lower_arms(body):
    """24 degrees down. It is linear, so it can be done to every shape change on its own."""
    lowered = body.copy()
    for side, sign in (("L", -1), ("R", 1)):
        c, s = np.cos(np.radians(24)), np.sin(np.radians(24)) * sign
        turn = np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]]) - np.eye(3)
        shoulder = joint(body, side.lower() + "-shoulder")
        lowered += arms[side][:, None] * ((body - shoulder) @ turn.T)
    return lowered


def packed(head):
    text = json.dumps(head, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    return struct.pack("<I", len(text)) + text


def average(sex, age):
    return points + sum(target(f"{origin}-{sex}-{age}") for origin in ("african", "asian", "caucasian")) / 3


def make_body(sex):
    young = average(sex, "young")
    changes = {"base": young, "old": average(sex, "old") - young}
    order, corners = ["base", "old"], []
    for muscle in LEVELS:
        for weight in LEVELS:
            change = target(f"universal-{sex}-young-{muscle}muscle-{weight}weight")
            corners.append([round(litres(young + change), 2), round(body_fat(young + change, sex), 2)])
            middle = muscle == weight == "average"  # The base itself.
            order.append(None if middle else f"{muscle}-{weight}")
            if not middle:
                changes[order[-1]] = change
    for height in ("min", "max"):
        order.append(height)
        changes[height] = target(f"height/{sex}-young-averagemuscle-averageweight-{height}height")

    shapes, data = [], b""
    for name in order:
        if name is None:
            shapes.append(None)
            continue
        moved = lower_arms(changes[name])
        moved = np.concatenate([moved[:SKIN], [joint(moved, name) for name in JOINTS]])
        scale = float(abs(moved).max()) / 32_767
        shapes.append({"name": name, "scale": scale})
        data += np.round(moved / scale).astype("<i2").tobytes()
        if name == "base":
            base = moved
    forearm = (part("L", FOREARM) - part("R", FOREARM))[:SKIN]
    parts = [np.round(x * 127).astype("i1").tobytes() for x in (forearm, (arms["L"] + arms["R"])[:SKIN])]
    head = {"vertices": SKIN, "triangles": len(faces), "joints": JOINTS, "shapes": shapes, "corners": corners}
    file = packed(head) + faces.astype("<u2").tobytes() + data + parts[0] + parts[1]
    (OUT / f"{sex}.bin").write_bytes(file)
    return base


# --- The organs -----------------------------------------------------------------------------------

TYPES = {5123: "<u2", 5125: "<u4", 5126: "<f4"}
BLOOD = r"^(?!.*(thalmic|retinal|descending_artery|marginal_artery$)).*(aort|arter)"


def read_organ(file, keep):
    raw = (ORGANS / file).read_bytes()
    size = struct.unpack("<I", raw[12:16])[0]
    gltf, raw = json.loads(raw[20 : 20 + size]), raw[28 + size :]

    def numbers(index, wide):
        accessor = gltf["accessors"][index]
        view = gltf["bufferViews"][accessor["bufferView"]]
        kind = np.dtype(TYPES[accessor["componentType"]])
        assert view.get("byteStride", kind.itemsize * wide) == kind.itemsize * wide
        start = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        return np.frombuffer(raw, kind, accessor["count"] * wide, start).reshape(-1, wide)

    vertices, triangles, count = [], [], 0
    for mesh in gltf["meshes"]:
        for primitive in mesh["primitives"] if re.search(keep, mesh["name"]) else []:
            vertices.append(numbers(primitive["attributes"]["POSITION"], 3).astype(float))
            triangles.append(numbers(primitive["indices"], 1).astype(int) + count)
            count += len(vertices[-1])
    vertices, same = np.unique(np.round(np.concatenate(vertices), 5), axis=0, return_inverse=True)
    triangles = same.ravel()[np.concatenate(triangles).ravel()].reshape(-1, 3)
    a, b, c = triangles.T
    return vertices, triangles[(a != b) & (b != c) & (a != c)]


def make_organs(average_man):
    # HuBMAP's organs sit in the body of one man, 1.83 m tall. This puts them into the average one.
    ground, tall = average_man[:SKIN, 1].min(), np.ptp(average_man[:SKIN, 1])

    def fit(at, brain=False):
        up = (at[:, 1] + 0.9149) / 1.8295 * tall + ground
        if brain:
            return np.c_[at[:, 0] * 0.93, up, (at[:, 2] - 0.015) * 0.95 + 0.047]
        return np.c_[at[:, 0] * 0.9, up, (at[:, 2] - 0.007) * 0.78 + 0.036]

    kidneys = [read_organ(f"VH_M_Kidney_{side}.glb", "capsule") for side in "LR"]
    more = len(kidneys[0][0])
    organs = {
        "ventricles": (*read_organ("VH_M_Heart.glb", "ventricle$"), 5_000),
        "atria": (*read_organ("VH_M_Heart.glb", "atrium$"), 3_500),
        "aorta": (*read_organ("VH_M_Blood_Vasculature.glb", BLOOD), 7_000),
        "lung-l": (*read_organ("VH_M_Lung.glb", "left_.*bronchopulmonary_segment"), 4_000),
        "lung-r": (*read_organ("VH_M_Lung.glb", "right_.*bronchopulmonary_segment"), 4_500),
        "airways": (*read_organ("VH_M_Lung.glb", "trachea$|bronchus|carina"), 6_000),
        "brain": (
            *read_organ(
                "Allen_M_Brain.glb",
                "gyrus|gyri|cerebell|lobul|pons|medulla|midbrain|cortex|cune|operc|pole|insula",
            ),
            16_000,
        ),
        "liver": (*read_organ("VH_M_Liver.glb", "capsule"), 2_500),
        "kidneys": (
            np.concatenate([kidneys[0][0], kidneys[1][0]]),
            np.concatenate([kidneys[0][1], kidneys[1][1] + more]),
            2_600,
        ),
    }
    places = {  # In HuBMAP's man: where the drawn arteries begin, and the middle of the heart.
        "root": (0, 0.5, 0.028),
        "arm-l": (0.026, 0.612, 0.008),
        "arm-r": (-0.026, 0.606, 0.024),
        "neck-l": (0.013, 0.6, 0.021),
        "neck-r": (-0.026, 0.606, 0.024),
        "end": (0.012, 0.19, 0.025),
        "heart": (0.028, 0.475, 0.045),
    }
    with tempfile.TemporaryDirectory() as folder:
        for name, (vertices, triangles, goal) in organs.items():
            head = struct.pack("<III", len(vertices), len(triangles), goal)
            body = fit(vertices, name == "brain").astype("<f4").tobytes() + triangles.astype("<u4").tobytes()
            (Path(folder) / name).write_bytes(head + body)
        about = {
            "parts": list(organs),
            "points": {name: fit(np.array([at]))[0].round(4).tolist() for name, at in places.items()},
        }
        (Path(folder) / "about.json").write_text(json.dumps(about))
        subprocess.run(["node", HERE / "simplify.mjs", folder, OUT / "organs.bin"], check=True)


OUT.mkdir(parents=True, exist_ok=True)
make_body("female")
make_organs(make_body("male"))
