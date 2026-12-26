import type { LiveBreathing } from '@bodystream/breathing';
import type { Samples } from '@bodystream/live';
import { useEffect, useState } from 'react';
import type { Averages, Device, Live } from './api';
import { Body } from './Body';
import { ago, notRecording } from './format';
import type { LiveData } from './liveStream';
import { ESTIMATED, type Metric, METRICS, reading } from './metrics';
import { Behind, Wave } from './RealTime';
import { Card, Heading, LiveMark, Notice, Quiet, Side, Tile, Tiles } from './ui';

/** A watch that reported this recently shows its values as they are now. */
const LIVE_SECONDS = 8;

const isLive = (live: Live | undefined) =>
  live !== undefined && live.recording && !live.paused && live.ageSeconds < LIVE_SECONDS;
const isFresh = (samples: Samples | undefined) =>
  samples !== undefined && Date.now() - samples.updatedAt < LIVE_SECONDS * 1_000;

/** Today's averages, and how they are cut. */
export interface Today {
  from: Date;
  every: number;
  averages: Averages | undefined;
}

/** The body, a card for each metric, and how each watch is doing. */
export function Now({
  owner,
  devices,
  live,
  data,
  today,
  on,
  bodyOn,
  changes,
  onTouchBody,
}: {
  owner: string;
  devices: Device[];
  live: Live[];
  data: LiveData;
  today: Today;
  /** False while another page is shown. */
  on: boolean;
  /** False while the body is out of sight. */
  bodyOn: boolean;
  /** Goes up when the shape may have changed. */
  changes: number;
  onTouchBody: (touched: boolean) => void;
}) {
  return (
    <>
      <Body
        owner={owner}
        live={live}
        subscribe={data.subscribe}
        breathing={data.breathing}
        on={on && bodyOn}
        changes={changes}
        onTouch={onTouchBody}
      />
      {on && (
        <Metrics live={live} watches={data.watches} breathing={data.breathing} today={today} />
      )}
      {devices.map((device) => (
        <WatchCard
          key={device.id}
          device={device}
          live={live.find(({ id }) => id === device.id)}
          samples={data.watches.get(device.id)}
        />
      ))}
    </>
  );
}

function Metrics({
  live,
  watches,
  breathing,
  today,
}: {
  live: Live[];
  watches: Map<string, Samples>;
  breathing: Map<string, LiveBreathing>;
  today: Today;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  // With more than one watch, the one that said something last.
  const [id, samples] =
    [...watches]
      .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
      .find(([, each]) => isFresh(each)) ?? [];
  const rate = id === undefined ? null : breathing.get(id)?.rate;
  const newest = samples
    ? { ...samples.newest(now), ...(rate != null && { breathing: [rate] }) }
    : live.find(isLive)?.values;

  const tile = (metric: Metric, stream?: 'ppg' | 'accelerometer') => (
    <Tile
      key={metric.name}
      label={metric.label}
      wide={stream !== undefined}
      {...reading(metric, newest, samples, today.averages, today.from, today.every)}
    >
      {stream && samples && <Wave samples={samples} stream={stream} />}
    </Tile>
  );
  const [heart, movement, ...others] = METRICS;
  return (
    <>
      <Tiles>
        {tile(heart!, 'ppg')}
        {tile(movement!, 'accelerometer')}
        {others.map((metric) => tile(metric))}
      </Tiles>
      <Quiet>{ESTIMATED}</Quiet>
    </>
  );
}

function WatchCard({
  device,
  live,
  samples,
}: {
  device: Device;
  live: Live | undefined;
  samples: Samples | undefined;
}) {
  const state = () => {
    if (!live?.recording || live.ageSeconds > 300) return ago(device.lastSeenAt);
    if (live.paused) return 'Paused while it charges. It goes on when you take it off the charger.';
    return isLive(live) ? 'Recording' : 'Recording. Live values start within a minute.';
  };
  return (
    <Card>
      <Side end={isLive(live) ? <LiveMark /> : null}>
        <Heading>{device.name}</Heading>
        <Quiet>{state()}</Quiet>
      </Side>
      {samples && isFresh(samples) && <Behind samples={samples} />}
    </Card>
  );
}

/** What is wrong with a watch, above everything else. */
export function Warnings({ device, live }: { device: Device; live: Live | undefined }) {
  const warning = notRecording(device.lastSeenAt, live?.recording);
  return (
    <>
      {warning && <Notice>{warning}</Notice>}
      {live?.problem && <Notice>The watch says: {live.problem}</Notice>}
    </>
  );
}
