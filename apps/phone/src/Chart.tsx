import { memo, useState } from 'react';
import { type GestureResponderEvent, StyleSheet, Text, View } from 'react-native';
import type { Average } from './api';
import { type Metric, plain, range, words } from './metrics';
import { color } from './ui';

const HEIGHT = 84;
const THICK = 2;
/** Room for the numbers at the side. */
const SIDE = 48;

interface Mark {
  /** Which row. */
  i: number;
  top: number;
  bottom: number;
  /** Where the average is, or null for an amount. */
  at: number | null;
}

/** Where the marks of a chart go. A row without data makes none, so that a gap stays a gap. */
export function marks(rows: Average[], amount: boolean, height: number) {
  const known = rows.filter((row) => row !== null);
  const tops = known.map(([value, , high]) => (amount ? value : (high ?? value)));
  const bottoms = known.map(([value, low]) => (amount ? 0 : (low ?? value)));
  const [low, high] = [Math.min(...bottoms), Math.max(...tops)];
  const y = (value: number) => (high > low ? ((high - value) / (high - low)) * height : height / 2);
  return {
    low,
    high,
    bars: rows.flatMap((row, i): Mark[] => {
      if (!row) return [];
      const [value, least, most] = row;
      if (amount)
        return value > 0
          ? [{ i, top: Math.min(y(value), height - 1), bottom: height, at: null }]
          : [];
      const middle = y(value);
      const [top, bottom] = [y(most ?? value), y(least ?? value)];
      return [
        { i, top: Math.min(top, middle - 1), bottom: Math.max(bottom, middle + 1), at: middle },
      ];
    }),
  };
}

/** One metric over a time. Touch it to read one place. */
export function Chart({
  metric,
  whole,
  rows,
  ticks,
  named,
  nameOf,
}: {
  metric: Metric;
  whole: Average;
  rows: Average[];
  ticks: string[];
  /** The ticks name what is between two lines, like days, and not the lines, like hours. */
  named: boolean;
  /** When a row was, in words. */
  nameOf: (row: number) => string;
}) {
  const [width, setWidth] = useState(0);
  const [touched, setTouched] = useState<number>();
  const row = touched === undefined ? undefined : (rows[touched] ?? null);
  const shown = row === undefined ? whole : row;
  const between = range(metric, shown);
  const touch = ({ nativeEvent }: GestureResponderEvent) => {
    const at = Math.floor((nativeEvent.locationX / Math.max(1, width)) * rows.length);
    setTouched(Math.max(0, Math.min(rows.length - 1, at)));
  };
  const value = shown ? words(metric, shown[0]) : 'Nothing';
  return (
    <View>
      <View style={styles.head}>
        <Text style={styles.name}>{metric.label}</Text>
        <Text style={styles.value}>{value}</Text>
      </View>
      <View style={styles.head}>
        <Text style={styles.quiet}>
          {touched !== undefined
            ? nameOf(touched)
            : metric.name === 'steps'
              ? 'In all'
              : 'On average'}
        </Text>
        <Text style={styles.quiet}>{between}</Text>
      </View>
      <View
        style={styles.plot}
        accessible
        accessibilityLabel={`${metric.label}: ${value}${between ? `, ${between}` : ''}`}
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onResponderGrant={touch}
        onResponderMove={touch}
        onResponderRelease={() => setTouched(undefined)}
        onResponderTerminate={() => setTouched(undefined)}
      >
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Marks metric={metric} rows={rows} width={width} />
          {touched !== undefined && (
            <View style={[styles.finger, { left: ((touched + 0.5) / rows.length) * width }]} />
          )}
        </View>
      </View>
      <View style={[styles.head, styles.ticks]}>
        {ticks.map((tick, i) => (
          <Text key={i} style={[styles.tick, named && styles.named]}>
            {tick}
          </Text>
        ))}
      </View>
    </View>
  );
}

const Marks = memo(function Marks({
  metric,
  rows,
  width,
}: {
  metric: Metric;
  rows: Average[];
  width: number;
}) {
  const { low, high, bars } = marks(rows, metric.amount ?? false, HEIGHT);
  const step = width / rows.length;
  const scale = metric.scale ?? 1;
  return (
    <>
      {bars.map(({ i, top, bottom, at }) => (
        <View
          key={i}
          style={[
            at === null ? styles.bar : styles.band,
            {
              left: i * step,
              width: Math.max(1, step - 0.75),
              top,
              height: Math.max(1, bottom - top),
            },
          ]}
        >
          {at !== null && <View style={[styles.middle, { top: at - top - THICK / 2 }]} />}
        </View>
      ))}
      <Text style={[styles.edge, styles.high]}>{plain(metric, high * scale)}</Text>
      {!metric.amount && high > low && (
        <Text style={[styles.edge, styles.low]}>{plain(metric, low * scale)}</Text>
      )}
    </>
  );
});

const styles = StyleSheet.create({
  head: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  name: { fontSize: 16, fontWeight: '600', color: color.text },
  value: { fontSize: 16, fontWeight: '600', color: color.text, fontVariant: ['tabular-nums'] },
  quiet: { fontSize: 13, lineHeight: 18, color: color.quiet, fontVariant: ['tabular-nums'] },
  plot: { height: HEIGHT, marginTop: 8, marginRight: SIDE },
  bar: { position: 'absolute', backgroundColor: color.accent, borderRadius: 1 },
  band: { position: 'absolute', backgroundColor: '#B9DAD8', borderRadius: 1 },
  middle: { position: 'absolute', left: 0, right: 0, height: THICK, backgroundColor: color.accent },
  finger: { position: 'absolute', top: 0, bottom: 0, width: 1, backgroundColor: color.text },
  edge: {
    position: 'absolute',
    right: -SIDE,
    width: SIDE,
    textAlign: 'right',
    fontSize: 12,
    lineHeight: 14,
    color: color.quiet,
    fontVariant: ['tabular-nums'],
  },
  high: { top: 0 },
  low: { bottom: 0 },
  ticks: { gap: 0, marginRight: SIDE, marginTop: 4, borderTopWidth: 1, borderTopColor: color.line },
  named: { flex: 1 },
  tick: { fontSize: 12, lineHeight: 18, color: color.quiet },
});
