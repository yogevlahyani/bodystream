import { memo, useRef, useState } from 'react';
import { type GestureResponderEvent, StyleSheet, Text, View } from 'react-native';
import type { Average } from './api';
import { type Metric, plain, range as between, words } from './metrics';
import { momentAt, placeOf, type Range } from './range';
import { color } from './ui';

const HEIGHT = 84;
const THICK = 2;
/** Room for the numbers at the side. */
const SIDE = 48;
/** So far a finger moves sideways before it marks a time, and not just reads one. */
const SLOP = 6;
/** So close to an end of the marked time, a finger takes that end. */
const GRAB = 28;

/** Something that was saved about a time. */
export interface Saved extends Range {
  kind: 'label' | 'note';
}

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

/** One metric over a time. Touch it to read one place, and drag across it to mark a time. */
export function Chart({
  metric,
  whole,
  rows,
  ticks,
  named,
  nameOf,
  shown,
  saved,
  marked,
  onMark,
  onMarked,
}: {
  metric: Metric;
  whole: Average;
  rows: Average[];
  ticks: string[];
  /** The ticks name what is between two lines, like days, and not the lines, like hours. */
  named: boolean;
  /** When a row was, in words. */
  nameOf: (row: number) => string;
  shown: Range;
  saved: Saved[];
  marked: Range | null;
  onMark: (range: Range | null) => void;
  /** The finger is up again. */
  onMarked: () => void;
}) {
  const [width, setWidth] = useState(0);
  const [touched, setTouched] = useState<number>();
  const finger = useRef({ x: 0, pageX: 0, pageY: 0, anchor: 0 });
  const row = touched === undefined ? undefined : (rows[touched] ?? null);
  const average = row === undefined ? whole : row;
  const low = between(metric, average);
  const value = average ? words(metric, average[0]) : 'Nothing';

  const read = (x: number) =>
    setTouched(
      Math.max(0, Math.min(rows.length - 1, Math.floor((x / Math.max(1, width)) * rows.length))),
    );
  const start = ({ nativeEvent: { locationX, pageX, pageY } }: GestureResponderEvent) => {
    finger.current = { x: locationX, pageX, pageY, anchor: 0 };
    read(locationX);
  };
  const isSideways = ({ nativeEvent }: GestureResponderEvent) => {
    const { pageX, pageY } = finger.current;
    const across = Math.abs(nativeEvent.pageX - pageX);
    return across > SLOP && across > Math.abs(nativeEvent.pageY - pageY);
  };
  /** The other end of the marked time, or a new one that starts here. */
  const grab = () => {
    const { x } = finger.current;
    const ends = marked
      ? [
          { away: Math.abs(placeOf(marked.from, width, shown) - x), other: marked.to },
          { away: Math.abs(placeOf(marked.to, width, shown) - x), other: marked.from },
        ].sort((a, b) => a.away - b.away)
      : [];
    finger.current.anchor =
      ends[0] && ends[0].away < GRAB ? ends[0].other : momentAt(x, width, shown);
  };
  const mark = ({ nativeEvent }: GestureResponderEvent) => {
    const { x, pageX, anchor } = finger.current;
    const now = x + nativeEvent.pageX - pageX;
    const at = momentAt(now, width, shown);
    read(now);
    onMark(at === anchor ? null : { from: Math.min(anchor, at), to: Math.max(anchor, at) });
  };
  const end = () => setTouched(undefined);
  const release = () => {
    end();
    onMarked();
  };

  const span = ({ from, to }: Range) => {
    const left = placeOf(from, width, shown);
    return { left, width: Math.max(THICK, placeOf(to, width, shown) - left) };
  };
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
        <Text style={styles.quiet}>{low}</Text>
      </View>
      <View
        style={styles.plot}
        accessible
        accessibilityLabel={`${metric.label}: ${value}${low ? `, ${low}` : ''}`}
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        onTouchStart={start}
        onTouchEnd={end}
        onTouchCancel={end}
        onMoveShouldSetResponder={isSideways}
        onResponderGrant={grab}
        onResponderMove={mark}
        onResponderRelease={release}
        // The page doesn't scroll away under a finger that marks a time.
        onResponderTerminationRequest={() => false}
        onResponderTerminate={release}
      >
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {saved.map((each, i) => (
            <View
              key={i}
              style={[styles.span, each.kind === 'label' ? styles.label : styles.note, span(each)]}
            />
          ))}
          {marked && <View style={[styles.span, styles.marked, span(marked)]} />}
          <Marks metric={metric} rows={rows} width={width} />
          {marked &&
            [marked.from, marked.to].map((at, i) => (
              <View key={i} style={[styles.end, { left: placeOf(at, width, shown) }]}>
                <View style={styles.knob} />
              </View>
            ))}
          {touched !== undefined && !marked && (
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
  span: { position: 'absolute', top: -4, bottom: 0, borderRadius: 2 },
  label: { backgroundColor: color.label },
  note: { backgroundColor: color.note },
  marked: { backgroundColor: '#CFE6E4' },
  end: {
    position: 'absolute',
    top: -4,
    bottom: 0,
    width: THICK,
    marginLeft: -THICK / 2,
    backgroundColor: color.text,
    alignItems: 'center',
  },
  knob: {
    position: 'absolute',
    bottom: -7,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: color.text,
  },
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
