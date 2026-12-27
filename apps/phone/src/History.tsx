import { Fragment, type ReactElement, useCallback, useEffect, useMemo, useState } from 'react';
import {
  type Activity,
  type Averages,
  type Day,
  getActivity,
  getAverages,
  getDays,
  getLabels,
  type Label,
} from './api';
import { Chart } from './Chart';
import {
  clock,
  dayLines,
  dayName,
  dayOf,
  daysAgo,
  labelTime,
  labelTitle,
  type Line,
  megabytes,
  messageOf,
} from './format';
import { MarkPanel } from './MarkPanel';
import { ESTIMATED, METRICS } from './metrics';
import { PhoneDay } from './PhoneDay';
import { closer, isIn, lengthOf, moved, type Range, rowMinutes } from './range';
import { type Mark, marksOf } from './saved';
import {
  Button,
  Card,
  color,
  Group,
  Heading,
  Inside,
  Page,
  Problem,
  Quiet,
  Row,
  Side,
  Small,
  Stepper,
  Switcher,
  TitleBar,
} from './ui';

const SPANS = { Day: 1, Week: 7 } as const;
type Span = keyof typeof SPANS;
const NAMES = Object.keys(SPANS) as Span[];
/** Names to choose from come from the labels of the days before too. */
const NAMED_DAYS = 14;
/** The server goes no further back. */
const MOST_DAYS = 365;

/** What was measured on a day or in a week. [version] goes up when there may be more of today. */
export function History({
  version,
  refreshControl,
}: {
  version: number;
  refreshControl: ReactElement;
}) {
  const [span, setSpan] = useState<Span>('Day');
  /** How many days ago the last day of what is shown was. */
  const [back, setBack] = useState(0);
  return (
    <Past
      key={`${span} ${dayOf(daysAgo(back))}`}
      span={span}
      back={back}
      version={back === 0 ? version : 0}
      refreshControl={refreshControl}
      onSpan={(next) => {
        setSpan(next);
        setBack(0);
      }}
      onBack={setBack}
    />
  );
}

const weekday = (at: Date | number) =>
  new Date(at).toLocaleDateString('en-US', { weekday: 'short' });
const short = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
/** With seconds only if there are any. */
const time = (at: number) => clock(at, at % 60_000 >= 1_000);

function Past({
  span,
  back,
  version,
  refreshControl,
  onSpan,
  onBack,
}: {
  span: Span;
  back: number;
  version: number;
  refreshControl: ReactElement;
  onSpan: (span: Span) => void;
  onBack: (back: number) => void;
}) {
  const days = SPANS[span];
  const day = dayOf(daysAgo(back));
  const word = span.toLowerCase();
  const all = useMemo(
    () => ({ from: +daysAgo(back + days - 1), to: +daysAgo(back - 1) }),
    [back, days],
  );
  const [shown, setShown] = useState<Range>(all);
  const isClose = lengthOf(shown) < lengthOf(all);

  const [averages, setAverages] = useState<{ of: Range; is: Averages }>();
  const [stored, setStored] = useState<Day>();
  const [labels, setLabels] = useState<Label[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [problem, setProblem] = useState('');

  const loadSaved = useCallback(async () => {
    const [from, to] = [new Date(all.from), new Date(all.to)];
    const [newDays, newLabels, newActivity] = await Promise.all([
      days === 1 ? getDays(back + 1) : [],
      getLabels(daysAgo(back + days - 1 + NAMED_DAYS), to),
      // A note from the evening before can reach into this day.
      getActivity(daysAgo(back + days), to),
    ]);
    setStored(newDays.find((each) => each.day === day));
    setLabels(newLabels);
    setActivity(
      newActivity.filter(({ kind, startsAt }) => kind === 'note' || startsAt >= from.toISOString()),
    );
  }, [all, back, day, days]);

  useEffect(() => {
    loadSaved().catch((error: unknown) => setProblem(messageOf(error)));
  }, [loadSaved, version]);
  useEffect(() => {
    let old = false;
    getAverages(new Date(shown.from), new Date(shown.to), rowMinutes(shown))
      .then((is) => {
        if (old) return;
        setAverages({ of: shown, is });
        setProblem('');
      })
      .catch((error: unknown) => !old && setProblem(messageOf(error)));
    return () => {
      old = true;
    };
  }, [shown, version]);

  const marks = useMemo(
    () =>
      marksOf(
        labels,
        activity.filter(({ kind }) => kind === 'note'),
      ),
    [activity, labels],
  );
  const inside = marks.filter((mark) => isIn(mark, shown));
  const names = [...new Set(labels.flatMap(({ name }) => name ?? []))].slice(0, 8);

  /** The time that is marked on the charts, and the label or note that is being written about it. */
  const [marked, setMarked] = useState<Range | null>(null);
  const [mark, setMark] = useState<Mark>();
  /** Not before the finger is up, so that nothing moves under it. */
  const [asking, setAsking] = useState(false);
  const close = () => {
    setMarked(null);
    setMark(undefined);
    setAsking(false);
  };
  const look = (next: Range) => {
    close();
    setShown(next);
  };
  const timeOf = ({ from, to }: Range) => {
    const named = (at: number) => (days === 1 ? '' : `${weekday(at)} `);
    if (to <= from) return named(from) + time(from);
    const end = weekday(from) === weekday(to) ? '' : named(to);
    return `${named(from)}${time(from)} – ${end}${time(to)}`;
  };

  const name = () => {
    if (isClose) return timeOf(shown);
    if (days === 1) return dayName(day);
    return back === 0
      ? 'Last 7 days'
      : `${short(daysAgo(back + days - 1))} – ${short(daysAgo(back))}`;
  };
  const step = isClose
    ? {
        what: 'time',
        back: shown.from > all.from ? () => look(moved(shown, -1, all)) : undefined,
        forward: shown.to < all.to ? () => look(moved(shown, 1, all)) : undefined,
      }
    : {
        what: word,
        back: back + 2 * days <= MOST_DAYS ? () => onBack(back + days) : undefined,
        forward: back > 0 ? () => onBack(Math.max(0, back - days)) : undefined,
      };

  const near = marked && closer(marked, all);
  const panel = marked && asking && (
    <MarkPanel
      key={mark ? (mark.label?.id ?? mark.note?.startsAt ?? mark.kind) : 'time'}
      range={marked}
      mark={mark}
      marks={marks}
      names={names}
      timeOf={timeOf}
      onCloser={near && lengthOf(near) < lengthOf(shown) ? () => setShown(near) : null}
      onAdd={(kind) => setMark({ ...marked, kind, name: null })}
      onDone={async () => {
        await loadSaved();
        close();
      }}
      onClose={close}
    />
  );
  return (
    <Page refreshControl={refreshControl} footer={panel}>
      <TitleBar>History</TitleBar>
      <Switcher names={NAMES} shown={span} onShow={onSpan} />
      <Stepper
        back={{ label: `The ${step.what} before`, onPress: step.back }}
        forward={{ label: `The ${step.what} after`, onPress: step.forward }}
      >
        {name()}
      </Stepper>
      {isClose && <Button kind="plain" label={`Whole ${word}`} onPress={() => look(all)} />}
      <Problem>{problem}</Problem>
      <Card>
        {averages ? (
          <Charts
            averages={averages.is}
            shown={averages.of}
            days={days}
            saved={inside.filter((each) => each !== mark)}
            marked={marked}
            onMark={(range) => {
              // Someone who is writing keeps the time that they had.
              if (range || !asking) setMarked(range);
            }}
            onMarked={() => setAsking(true)}
          />
        ) : (
          <Quiet>{problem ? 'No averages.' : 'Loading'}</Quiet>
        )}
        {back === 0 && !isClose && <Quiet>The watch sends its data every half hour.</Quiet>}
      </Card>
      {inside.length > 0 && (
        <Card>
          <Heading>Labels and notes</Heading>
          {inside.map((each) => (
            <Row
              key={each.label?.id ?? each.note!.startsAt}
              dot={color[each.kind]}
              label={each.label ? labelTitle(each.label) : each.name!}
              value={
                each.label
                  ? `${days === 1 ? '' : `${weekday(each.from)} `}${labelTime(each.label)}`
                  : timeOf(each)
              }
              onPress={() => {
                setMarked({ from: each.from, to: each.to });
                setMark(each);
                setAsking(true);
              }}
            />
          ))}
        </Card>
      )}
      {days === 1 && !isClose && (
        <PhoneDay activity={activity.filter(({ kind }) => kind !== 'note')} />
      )}
      {stored && !isClose && <Stored day={stored} />}
    </Page>
  );
}

function Charts({
  averages: { metrics, waiting },
  shown,
  days,
  ...marking
}: {
  averages: Averages;
  shown: Range;
  days: number;
  saved: Mark[];
  marked: Range | null;
  onMark: (range: Range | null) => void;
  onMarked: () => void;
}) {
  const every = rowMinutes(shown) * 60_000;
  const named = lengthOf(shown) > 2 * 86_400_000;
  const ticks = named
    ? Array.from({ length: days }, (_, i) => weekday(shown.from + (i + 0.5) * 86_400_000))
    : Array.from({ length: 5 }, (_, i) => {
        const at = clock(shown.from + (i * lengthOf(shown)) / 4);
        return i === 4 && at === '00:00' ? '24:00' : at;
      });
  const nameOf = (row: number) => {
    const start = shown.from + row * every;
    const times = every > 60_000 ? `${clock(start)} – ${clock(start + every)}` : clock(start);
    return days === 1 ? times : `${weekday(start)} ${times}`;
  };
  const there = METRICS.filter(({ name }) => metrics[name]?.whole);
  const missing = METRICS.filter((metric) => !there.includes(metric));
  return (
    <>
      {there.length > 0 && (
        <Quiet>Drag across a chart to mark a time, and give it a label or a note.</Quiet>
      )}
      {there.map((metric) => (
        <Chart
          key={metric.name}
          metric={metric}
          {...metrics[metric.name]!}
          ticks={ticks}
          named={named}
          nameOf={nameOf}
          shown={shown}
          {...marking}
        />
      ))}
      {metrics['breathing_rate']?.whole && <Quiet>{ESTIMATED}</Quiet>}
      {there.length === 0 ? (
        <Quiet>Nothing from the watch.</Quiet>
      ) : (
        missing.length > 0 && (
          <Quiet>{`Nothing recorded: ${missing.map(({ label }) => label.toLowerCase()).join(', ')}.`}</Quiet>
        )
      )}
      {waiting > 0 && (
        <Quiet>The server is still working on a part of this. Look again in a few minutes.</Quiet>
      )}
    </>
  );
}

/** How much of each sensor's raw data the server has. */
function Stored({ day }: { day: Day }) {
  const [open, setOpen] = useState<string>();
  const { allDay, measured, also } = dayLines(day);
  const row = ({ label, value, times }: Line) => (
    <Fragment key={label}>
      <Row
        label={label}
        value={value}
        open={open === label}
        {...(times.length > 0 && {
          onPress: () => setOpen(open === label ? undefined : label),
        })}
      />
      {open === label && (
        <Inside>
          {times.map(({ at, length }, i) => (
            <Small key={i} start={at} end={length} />
          ))}
        </Inside>
      )}
    </Fragment>
  );
  return (
    <Card>
      <Side end={<Quiet>{megabytes(day.bytes)}</Quiet>}>
        <Heading>Raw data</Heading>
      </Side>
      <Group>Recorded all day</Group>
      {allDay.map(row)}
      <Group>Only when you measure it on the watch</Group>
      {measured.map(row)}
      {also.length > 0 && <Group>Also stored</Group>}
      {also.map(row)}
    </Card>
  );
}
