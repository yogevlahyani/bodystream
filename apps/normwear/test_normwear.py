import gzip
import json
from pathlib import Path

import numpy as np
import torch

from model import SAMPLES, NormWear
from windows import MINUTE, prepare, read, windows

START = 1_766_620_800_000  # A midnight in UTC.
GOLDEN = Path(__file__).parents[2] / "packages/blocks/fixtures/golden.wd1"


def block(**streams):
    """A file as the watch writes it."""
    header, body = [], b""
    for name, columns in streams.items():
        header.append({"name": name, "count": len(columns["t"]), "columns": [[c, "i64" if c == "t" else "i32"] for c in columns]})
        body += b"".join(np.asarray(v).astype("<i8" if c == "t" else "<i4").tobytes() for c, v in columns.items())
    head = json.dumps({"streams": header}).encode()
    return gzip.compress(b"WD01" + len(head).to_bytes(4, "little") + head + body)


def recording(minutes, pulse=lambda minute: True, keep=lambda t: t >= 0, start=START):
    t = start + np.arange(minutes * 1500) * 40
    t = t[keep(t - start)]
    beat = np.sin(2 * np.pi * 1.2 * t / 1000)
    seconds = start + np.arange(minutes * 60) * 1000
    status = [1 if pulse((s - start) // MINUTE) else -3 for s in seconds]
    return block(
        ppg={"t": t, "green": 2_000_000 + 9_000 * beat, "green_status": 0 * t},
        accelerometer={"t": t, "x": 0 * t + 100, "y": 50 * beat, "z": 0 * t + 4096},
        heart_rate={"t": seconds, "bpm": 0 * seconds + 72, "status": status},
    )


def minutes(files, start=START, days=1):
    return [(at - START) // MINUTE for at, *_ in windows(files, start, start + days * 1440 * MINUTE)]


def test_reads_the_file_that_the_watch_and_the_server_are_tested_with():
    streams = read(gzip.compress(GOLDEN.read_bytes()))
    assert streams["ppg"]["green"].tolist() == [2097152, -5]
    assert streams["skin_temp"]["object"].tolist() == [33.5]


def test_one_window_a_minute():
    found = list(windows([recording(5)], START, START + 1440 * MINUTE))
    assert [at - START for at, *_ in found] == [m * MINUTE + 22_000 for m in range(5)]
    _, signal, average, size = found[0]
    assert signal.shape == (4, SAMPLES) and signal.dtype == np.float32
    assert np.allclose(average, [2_000_000, 100, 0, 4096], atol=300)
    assert np.allclose(np.abs(signal[[0, 2]]).mean(1), 1)
    assert np.allclose(size[[1, 3]], 0, atol=1e-3)


def test_leaves_out_the_time_off_the_wrist():
    assert minutes([recording(30, pulse=lambda m: m < 10)]) == list(range(12))
    assert minutes([recording(30, pulse=lambda m: False)]) == []


def test_goes_around_a_gap_and_leaves_out_a_minute_without_room():
    short = recording(3, keep=lambda t: (t < 28_000) | (t > 31_000))
    assert next(windows([short], START, START + MINUTE))[0] - START == 32_000
    assert minutes([recording(3, keep=lambda t: (t < 60_000) | (t % 5_000 > 1_000))]) == [0]


def test_joins_files_in_any_order_and_keeps_to_the_day():
    files = [recording(5, start=START + 5 * MINUTE), recording(5), recording(5)]
    assert minutes(files) == list(range(10))
    assert minutes(files, start=START + 3 * MINUTE) == list(range(3, 10))


def test_prepare_takes_out_the_slope():
    t = np.arange(SAMPLES)
    wave = np.sin(t / 5)
    plain, _, _ = prepare(wave[None])
    tilted, average, _ = prepare((wave + 3 * t + 70)[None])
    assert np.allclose(plain, tilted, atol=1e-4)
    assert np.isclose(average[0], 70 + 3 * (SAMPLES - 1) / 2, atol=0.1)


def test_the_model_takes_a_window_and_the_channels_see_each_other():
    torch.manual_seed(0)
    model = NormWear().eval()
    x = torch.randn(2, 4, SAMPLES)
    with torch.inference_mode():
        before = model(x)
        x[0, 0] = 0
        after = model(x)
    assert before.shape == (2, 4, 768)
    assert torch.equal(before[1], after[1])
    assert not torch.allclose(before[0, 3], after[0, 3])
