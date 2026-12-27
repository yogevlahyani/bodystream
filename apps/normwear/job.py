"""Turns each day of a watch's raw samples into NormWear's numbers, and ends.

Does every day (UTC) that is over and has no result yet, or got more data since. So a day that failed,
or a watch that was offline for a week, is caught up on by the next run.
"""
import datetime
import io
import os
import signal
import time

import boto3
import numpy as np
import psycopg
import torch
from botocore.config import Config
from botocore.exceptions import ClientError

from model import load
from windows import CHANNELS, windows

BATCH = 4
DAY = datetime.timedelta(days=1)

DAYS = """
    select user_id, day::date, max(received_at)
    from block, generate_series(date_trunc('day', starts_at at time zone 'UTC'), ends_at at time zone 'UTC', '1 day') as day
    where streams @> '[{"name": "ppg"}]' and day < date_trunc('day', now() at time zone 'UTC')
    group by 1, 2
    order by 2, 1
"""
FILES = """
    select device_id, boot, seq
    from block
    where user_id = %s and ends_at >= %s and starts_at < %s and streams @> '[{"name": "ppg"}]'
    order by starts_at
"""


class Bucket:
    def __init__(self, env):
        path = env.get("S3_FORCE_PATH_STYLE", "").lower() in ("1", "true", "yes", "on")
        self.name = env["S3_BUCKET"]
        self.client = boto3.client(
            "s3",
            endpoint_url=env["S3_ENDPOINT"],
            region_name=env.get("S3_REGION") or "auto",
            aws_access_key_id=env["S3_ACCESS_KEY_ID"],
            aws_secret_access_key=env["S3_SECRET_ACCESS_KEY"],
            config=Config(s3={"addressing_style": "path" if path else "virtual"}, retries={"max_attempts": 5}),
        )

    def get(self, key):
        return self.client.get_object(Bucket=self.name, Key=key)["Body"].read()

    def put(self, key, body, until):
        self.client.put_object(Bucket=self.name, Key=key, Body=body, Metadata={"until": until.isoformat()})

    def until(self, key):
        """Up to when the uploads are in this result, or None if there is no result yet."""
        try:
            found = self.client.head_object(Bucket=self.name, Key=key)["Metadata"]["until"]
            return datetime.datetime.fromisoformat(found)
        except ClientError as error:
            if error.response["ResponseMetadata"]["HTTPStatusCode"] == 404:
                return None
            raise


def look(model, signals):
    parts = [model(torch.from_numpy(np.stack(signals[i : i + BATCH]))) for i in range(0, len(signals), BATCH)]
    return torch.cat(parts).numpy().astype("f2")


def main(env):
    bucket = Bucket(env)
    # Reads only: whatever goes wrong here, the recordings stay as they are.
    with psycopg.connect(env["DATABASE_URL"], options="-c default_transaction_read_only=on") as db:
        now = db.execute("select now()").fetchone()[0]
        todo = []
        for user, day, received in db.execute(DAYS).fetchall():
            key = f"{user}/normwear/{day}.npz"  # Under the person's folder, so it goes with their account.
            until = bucket.until(key)
            if until is None or until < received:
                start = datetime.datetime.combine(day, datetime.time(), datetime.UTC)
                files = db.execute(FILES, (user, start, start + DAY)).fetchall()
                todo.append((day, key, start, [f"{user}/{device}/{boot}-{seq}.wd1.gz" for device, boot, seq in files]))
    if not todo:
        return print("Nothing new")

    model = load(env.get("WEIGHTS", "normwear.pt"))
    for day, key, start, files in todo:
        began = time.monotonic()
        ms = int(start.timestamp() * 1000)
        found = list(windows((bucket.get(name) for name in files), ms, ms + 86_400_000))
        times, signals, averages, sizes = zip(*found) if found else ((), (), (), ())
        file = io.BytesIO()
        np.savez_compressed(
            file,
            t=np.array(times, "i8"),
            numbers=look(model, signals) if found else np.empty((0, len(CHANNELS), 768), "f2"),
            average=np.array(averages, "f4").reshape(-1, len(CHANNELS)),
            size=np.array(sizes, "f4").reshape(-1, len(CHANNELS)),
            channels=np.array(CHANNELS),
        )
        bucket.put(key, file.getvalue(), now)
        size = len(file.getvalue()) / 1e6
        print(f"{day}: {len(files)} files, {len(times)} minutes, {size:.1f} MB, {time.monotonic() - began:.0f} s", flush=True)


if __name__ == "__main__":
    # A run that hangs would cost money until somebody notices. What it finished is kept.
    signal.alarm(int(os.environ.get("STOP_AFTER_SECONDS", 3 * 3600)))
    torch.set_num_threads(int(os.environ.get("THREADS", 4)))
    with torch.inference_mode():
        main(os.environ)
