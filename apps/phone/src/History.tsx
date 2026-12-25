import { Fragment, useCallback, useEffect, useState } from 'react';
import { type Averages, type Day, getAverages, getDays, getLabels, type Label } from './api';
import { Chart } from './Chart';
import {
  clock,
  dayLines,
  dayName,
  dayOf,
  daysAgo,
  type Line,
  megabytes,
  messageOf,
} from './format';
import { Labels } from './Labels';
import { METRICS } from './metrics';
import { PhoneDay } from './PhoneDay';
import {
  Card,
  Group,
  Heading,
  Inside,
  Problem,
  Quiet,
  Row,
  Side,
  Small,
  Stepper,
  Switcher,
} from './ui';

const SPANS = {
  Day: { days: 1, every: 15 },
  Week: { days: 7, every: 120 },
} as const;
type Span = keyof typeof SPANS;
const NAMES = Object.keys(SPANS) as Span[];
/** Names to choose from come from the labels of the days before too. */
const NAMED_DAYS = 14;
/** The server goes no further back. */
const MOST_DAYS = 365;

/** What was measured on a day or in a week. [version] goes up when there may be more of today. */
export function History({ version }: { version: number }) {
  const [span, setSpan] = useState<Span>('Day');
  /** How many days ago the last day of what is shown was. */
  const [back, setBack] = useState(0);
  const { days } = SPANS[span];
  const from = daysAgo(back + days - 1);
  const last = daysAgo(back);
  const name = () => {
    if (days === 1) return dayName(dayOf(from));
    if (back === 0) return 'Last 7 days';
    const short = (date: Date) =>
      date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `${short(from)} – ${short(last)}`;
  };
  const word = span.toLowerCase();
  return (
    <>
      <Switcher
        names={NAMES}
        shown={span}
        onShow={(next) => {
          setSpan(next);
          setBack(0);
        }}
      />
      <Stepper
        back={{
          label: `The ${word} before`,
          onPress: back + 2 * days <= MOST_DAYS ? () => setBack(back + days) : undefined,
        }}
        forward={{
          label: `The ${word} after`,
          onPress: back > 0 ? () => setBack(Math.max(0, back - days)) : undefined,
        }}
      >
        {name()}
      </Stepper>
      <Past
        key={`${span} ${dayOf(from)}`}
        span={span}
        back={back}
        version={back === 0 ? version : 0}
      />
    </>
  );
}

function Past({ span, back, version }: { span: Span; back: number; version: number }) {
  const { days, every } = SPANS[span];
  const from = daysAgo(back + days - 1);
  const day = dayOf(from);
  const [averages, setAverages] = useState<Averages>();
  const [stored, setStored] = useState<Day>();
  const [labels, setLabels] = useState<Label[]>([]);
  const [problem, setProblem] = useState('');

  const load = useCallback(async () => {
    const until = daysAgo(back - 1);
    try {
      const [newAverages, newDays, newLabels] = await Promise.all([
        getAverages(daysAgo(back + days - 1), until, every),
        days === 1 ? getDays(back + 1) : [],
        days === 1 ? getLabels(daysAgo(back + NAMED_DAYS), until) : [],
      ]);
      setAverages(newAverages);
      setStored(newDays.find((each) => each.day === day));
      setLabels(newLabels);
      setProblem('');
    } catch (error) {
      setProblem(messageOf(error));
    }
  }, [back, day, days, every]);
  useEffect(() => {
    void load();
  }, [load, version]);

  return (
    <>
      <Problem>{problem}</Problem>
      <Card>
        {averages ? (
          <Charts averages={averages} from={from} days={days} every={every} />
        ) : (
          <Quiet>{problem ? 'No averages.' : 'Loading'}</Quiet>
        )}
        {back === 0 && <Quiet>The watch sends its data every half hour.</Quiet>}
      </Card>
      {days === 1 && (
        <Card>
          <Labels day={day} labels={labels} onChange={load} />
          <PhoneDay day={day} version={version} />
        </Card>
      )}
      {stored && <Stored day={stored} />}
    </>
  );
}

function Charts({
  averages: { metrics, waiting },
  from,
  days,
  every,
}: {
  averages: Averages;
  from: Date;
  days: number;
  every: number;
}) {
  const dayAt = (i: number) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
  const weekday = (date: Date) => date.toLocaleDateString('en-US', { weekday: 'short' });
  const ticks =
    days === 1
      ? ['00:00', '06:00', '12:00', '18:00', '24:00']
      : Array.from({ length: days }, (_, i) => weekday(dayAt(i)));
  const nameOf = (row: number) => {
    const start = from.getTime() + row * every * 60_000;
    const time = `${clock(start)} – ${clock(start + every * 60_000)}`;
    return days === 1 ? time : `${weekday(new Date(start))} ${time}`;
  };
  const there = METRICS.filter(({ name }) => metrics[name]?.whole);
  const missing = METRICS.filter((metric) => !there.includes(metric));
  return (
    <>
      {there.map((metric) => (
        <Chart
          key={metric.name}
          metric={metric}
          {...metrics[metric.name]!}
          ticks={ticks}
          named={days > 1}
          nameOf={nameOf}
        />
      ))}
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
