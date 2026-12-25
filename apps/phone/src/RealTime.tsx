import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { serverAhead } from './api';
import { seconds } from './format';
import type { Read, Samples } from '@bodystream/live';
import { color, Inside, Row, Small } from './ui';

const FRAME_MILLIS = 50;
const WINDOW_MILLIS = 4_000;
const POINTS = 100;
const HEIGHT = 48;
const THICK = 2;
/** So that the noise of a watch on a table doesn't fill the whole height. */
const LEAST = { ppg: 200, accelerometer: 400 };

const READ: Record<keyof typeof LEAST, Read> = {
  ppg: ([, green]) => green ?? null,
  accelerometer: ([, x, y, z]) => Math.hypot(x ?? 0, y ?? 0, z ?? 0),
};

/** How far the picture is behind the watch. */
export function Behind({ samples }: { samples: Samples }) {
  const [open, setOpen] = useState(false);
  const measured = samples.measured('ppg', serverAhead());
  if (!measured) return null;
  return (
    <>
      <Row
        label="Behind your watch"
        value={seconds(measured.delay)}
        open={open}
        onPress={() => setOpen(!open)}
      />
      {open && (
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
export function Wave({ samples, stream }: { samples: Samples; stream: keyof typeof LEAST }) {
  const [line, setLine] = useState<(number | null)[]>([]);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    let drawnAt = 0;
    let frame = requestAnimationFrame(function draw() {
      frame = requestAnimationFrame(draw);
      const now = Date.now();
      if (now - drawnAt < FRAME_MILLIS) return;
      drawnAt = now;
      setLine(samples.line(stream, READ[stream], WINDOW_MILLIS, POINTS, now));
    });
    return () => cancelAnimationFrame(frame);
  }, [samples, stream]);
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
    backgroundColor: color.accent,
  },
  none: { opacity: 0 },
});
