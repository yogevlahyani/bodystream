import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { serverAhead } from './api';
import { liveLines, seconds } from './format';
import type { Read, Samples } from '@bodystream/live';
import { Group, Inside, Row, Small, wave } from './ui';

const FRAME_MILLIS = 50;
const WINDOW_MILLIS = 4_000;
const POINTS = 100;
const HEIGHT = 56;
const THICK = 2;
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
  const [width, setWidth] = useState(0);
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
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {strokes(line, width, HEIGHT, LEAST[stream]).map((stroke, i) => (
        <View
          key={i}
          style={[
            styles.stroke,
            stroke
              ? {
                  transform: [
                    { translateX: stroke.x },
                    { translateY: stroke.y },
                    { rotate: `${stroke.angle}rad` },
                    // A little longer, so that the corners close.
                    { scaleX: stroke.length + 1 },
                  ],
                }
              : styles.none,
          ]}
        />
      ))}
    </View>
  );
}

/** The straight pieces of a line that fills [width] and [height]: the middle, slope and length of each. */
export function strokes(line: (number | null)[], width: number, height: number, least: number) {
  const known = line.filter((value) => value !== null);
  const low = Math.min(...known);
  const high = Math.max(...known);
  const scale = (height - THICK) / Math.max(least, high - low);
  const step = width / Math.max(1, line.length - 1);
  return line.slice(1).map((to, i) => {
    const from = line[i];
    if (to === null || from === null || from === undefined) return null;
    const rise = (from - to) * scale;
    return {
      x: (i + 0.5) * step,
      y: height / 2 - ((from + to) / 2 - (low + high) / 2) * scale,
      angle: Math.atan2(rise, step),
      length: Math.hypot(rise, step),
    };
  });
}

const styles = StyleSheet.create({
  wave: { height: HEIGHT, overflow: 'hidden' },
  // One point wide around its middle, and then stretched.
  stroke: {
    position: 'absolute',
    left: -0.5,
    top: -THICK / 2,
    width: 1,
    height: THICK,
    backgroundColor: wave,
  },
  none: { opacity: 0 },
});
