import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { serverAhead } from './api';
import { liveLines, seconds } from './format';
import type { Read, Samples } from './samples';
import { Group, Inside, Row, Small, wave } from './ui';

const FRAME_MILLIS = 50;
const WINDOW_MILLIS = 4_000;
const POINTS = 80;
const HEIGHT = 56;
/** So that the noise of a watch on a table doesn't fill the whole height. */
const LEAST = { ppg: 200, accelerometer: 400 };

const green: Read = ([, value]) => value ?? null;
const pull: Read = ([, x, y, z]) => Math.hypot(x ?? 0, y ?? 0, z ?? 0);

/** What the watch feels this moment, and how far behind it is. */
export function RealTime({ samples }: { samples: Samples }) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const measured = samples.measured('ppg', serverAhead());
  return (
    <>
      <Group>Your pulse, from the light signal</Group>
      <Wave samples={samples} stream="ppg" read={green} />
      <Group>Your wrist's movement</Group>
      <Wave samples={samples} stream="accelerometer" read={pull} />
      {liveLines(samples.newest(now)).map((line) => (
        <Row key={line.label} {...line} />
      ))}
      {measured && (
        <Row
          label="Behind your watch"
          value={seconds(measured.delay)}
          open={open}
          onPress={() => setOpen(!open)}
        />
      )}
      {measured && open && (
        <Inside>
          <Small
            start="Waiting on the watch"
            end={seconds(Math.max(0, measured.delay - measured.onTheWay))}
          />
          <Small start="On the way" end={seconds(measured.onTheWay)} />
          <Small start="Light samples" end={`${measured.perSecond.toFixed(1)} a second`} />
        </Inside>
      )}
    </>
  );
}

/** The last seconds as a moving line. */
function Wave({
  samples,
  stream,
  read,
}: {
  samples: Samples;
  stream: keyof typeof LEAST;
  read: Read;
}) {
  const [line, setLine] = useState<(number | null)[]>([]);
  useEffect(() => {
    let drawnAt = 0;
    let frame = requestAnimationFrame(function draw() {
      frame = requestAnimationFrame(draw);
      const now = Date.now();
      if (now - drawnAt < FRAME_MILLIS) return;
      drawnAt = now;
      setLine(samples.line(stream, read, WINDOW_MILLIS, POINTS, now));
    });
    return () => cancelAnimationFrame(frame);
  }, [samples, stream, read]);
  return (
    <View
      style={styles.wave}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {strokes(line, LEAST[stream]).map((stroke, i) => (
        <View
          key={i}
          style={[
            styles.stroke,
            stroke && {
              backgroundColor: wave,
              transform: [{ translateY: stroke.top }, { scaleY: stroke.height }],
            },
          ]}
        />
      ))}
    </View>
  );
}

/** One upright stroke per step of the line, from its value to the next one's, in the wave's height. */
export function strokes(line: (number | null)[], least: number) {
  const known = line.filter((value) => value !== null);
  if (known.length === 0) return line.slice(1).map(() => null);
  const low = Math.min(...known);
  const high = Math.max(...known);
  const scale = (HEIGHT - 2) / Math.max(least, high - low);
  const middle = (low + high) / 2;
  return line.slice(1).map((to, i) => {
    const from = line[i];
    if (to === null || from === null || from === undefined) return null;
    const y = (value: number) => HEIGHT / 2 - (value - middle) * scale;
    return { top: Math.min(y(from), y(to)) - 1, height: Math.abs(y(from) - y(to)) + 2 };
  });
}

const styles = StyleSheet.create({
  wave: { height: HEIGHT, flexDirection: 'row', overflow: 'hidden' },
  stroke: { flex: 1, height: 1, transformOrigin: 'top' },
});
