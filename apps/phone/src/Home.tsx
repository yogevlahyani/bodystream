import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, RefreshControl } from 'react-native';
import {
  type Day,
  type Device,
  getDays,
  getDevices,
  getLabels,
  getLive,
  type Label,
  type Live,
  pairWatch,
  removeDevice,
} from './api';
import { auth, getServer } from './auth';
import {
  ago,
  dayLines,
  dayName,
  dayOf,
  lacksBodySensors,
  liveLines,
  megabytes,
  notRecording,
  type Line,
} from './format';
import { BodyCard } from './Body';
import { Labels } from './Labels';
import { PhoneDay } from './PhoneDay';
import { forgetSparky } from './sparky';
import { SparkyCard } from './SparkyCard';
import { ThisPhone } from './ThisPhone';
import { endVisit, forgetTracking, sendTracking } from './tracking';
import { RealTime } from './RealTime';
import { useLive } from './liveStream';
import type { Samples } from '@bodystream/live';
import {
  Button,
  Card,
  Field,
  Group,
  Heading,
  Inside,
  LiveMark,
  Notice,
  Problem,
  Quiet,
  Row,
  Screen,
  Side,
  Small,
  TitleBar,
} from './ui';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A watch that reported this recently shows its values as they are now. */
const LIVE_SECONDS = 8;
const LIVE_EVERY = 2_000;
const REST_EVERY = 10_000;
const TRACK_EVERY = 60_000;

const active = (devices: Device[]) => devices.filter((device) => !device.revokedAt);

/** Labels, notes and phone use can be there before the first data of the day. */
function withToday(days: Day[]) {
  const today = dayOf(new Date());
  if (days.some(({ day }) => day === today)) return days;
  return [{ day: today, bytes: 0, streams: {}, recordings: {} }, ...days];
}

export function Home({ email }: { email: string }) {
  const [days, setDays] = useState<Day[]>();
  const [devices, setDevices] = useState<Device[]>();
  const [labels, setLabels] = useState<Label[]>([]);
  const [live, setLive] = useState<Live[]>([]);
  const samples = useLive();
  /** Goes up when the phone's own part may have changed. */
  const [version, setVersion] = useState(0);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const trackedAt = useRef(0);

  const load = useCallback(
    async (everything = false) => {
      if (everything || Date.now() - trackedAt.current >= TRACK_EVERY) {
        trackedAt.current = Date.now();
        // What can't be sent now stays on the phone until the next time.
        await sendTracking(email).catch(() => undefined);
        setVersion((old) => old + 1);
      }
      try {
        const [newDays, newDevices, newLabels] = await Promise.all([
          getDays(),
          getDevices(),
          getLabels(),
        ]);
        setDays(newDays);
        setDevices(active(newDevices));
        setLabels(newLabels);
        setProblem('');
      } catch (error) {
        setProblem(messageOf(error));
      }
    },
    [email],
  );

  // Everything again now and then, and the live values every 2 seconds, while the app is open.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loadedAt = 0;
    let round = 0;
    const tick = async (mine: number) => {
      if (Date.now() - loadedAt >= REST_EVERY) {
        loadedAt = Date.now();
        await load();
      }
      // A failure here is no news: the values just stop being live.
      const now = await getLive().catch((): Live[] => []);
      if (mine !== round) return;
      setLive(now);
      timer = setTimeout(() => void tick(mine), LIVE_EVERY);
    };
    const start = () => void tick(++round);
    const stop = () => {
      round++;
      clearTimeout(timer);
    };
    start();
    const subscription = AppState.addEventListener('change', (state) => {
      stop();
      if (state === 'active') {
        loadedAt = 0;
        start();
      }
    });
    return () => {
      stop();
      subscription.remove();
    };
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    await load(true);
    setRefreshing(false);
  };

  const confirmRemove = (device: Device) =>
    Alert.alert(`Remove ${device.name}?`, 'It can no longer send data. What it sent stays.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          removeDevice(device.id)
            .then(() => load())
            .catch((error: unknown) => setProblem(messageOf(error)));
        },
      },
    ]);

  const paired = devices !== undefined && devices.length > 0;
  const latest = days?.[0];
  // The watch itself says what is wrong, or the heart rate has started to come in.
  const explained = live.some(({ problem, values }) => problem || values['heart_rate']);
  // The watch asks every few seconds whether it was let in, and only then is it in the list.
  const waitForWatch = async () => {
    const known = devices?.map((device) => device.id) ?? [];
    for (let tries = 0; tries < 10; tries++) {
      if (active(await getDevices()).some((device) => !known.includes(device.id))) {
        await load();
        setAdding(false);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1_500));
    }
    throw new Error("The watch hasn't answered. Is Bodystream still open on it?");
  };

  return (
    <Screen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      <TitleBar
        {...(paired &&
          !adding && {
            action: { label: 'Pair another watch', sign: '+', onPress: () => setAdding(true) },
          })}
      >
        Bodystream
      </TitleBar>
      <Problem>{problem}</Problem>

      {(adding || devices?.length === 0) && (
        <Pair onPaired={waitForWatch} {...(adding && { onCancel: () => setAdding(false) })} />
      )}
      {devices?.map((device) => (
        <WatchCard
          key={device.id}
          device={device}
          live={live.find(({ id }) => id === device.id)}
          samples={samples.get(device.id)}
          onRemove={() => confirmRemove(device)}
        />
      ))}

      {paired && <BodyCard owner={email} live={live} />}

      {paired && days?.length === 0 && (
        <Quiet>No data yet. Press Record on the watch. It sends every half hour.</Quiet>
      )}
      {latest && lacksBodySensors(latest) && !explained && (
        <Notice>
          Only movement sensors came through. Heart, light, skin temperature, ECG and oxygen need
          Samsung's developer mode on the watch. Press Record there and see what it says.
        </Notice>
      )}
      {withToday(days ?? []).map((day) => (
        <DayCard key={day.day} day={day} labels={labels} onChange={load} version={version} />
      ))}

      {paired && <SparkyCard owner={email} />}
      <ThisPhone owner={email} onChange={() => void load(true)} />
      <Account email={email} />
    </Screen>
  );
}

function WatchCard({
  device,
  live,
  samples,
  onRemove,
}: {
  device: Device;
  live: Live | undefined;
  samples: Samples | undefined;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const warning = notRecording(device.lastSeenAt, live?.recording);
  const isLive = live !== undefined && live.recording && live.ageSeconds < LIVE_SECONDS;
  const state = () => {
    if (!live?.recording || live.ageSeconds > 300) return ago(device.lastSeenAt);
    return isLive ? 'Recording' : 'Recording. Live values start within a minute.';
  };
  return (
    <Card>
      <Side end={isLive ? <LiveMark /> : null}>
        <Heading>{device.name}</Heading>
        <Quiet>{state()}</Quiet>
      </Side>
      {warning && <Notice>{warning}</Notice>}
      {live?.problem && <Notice>The watch says: {live.problem}</Notice>}
      {isLive &&
        (samples && Date.now() - samples.updatedAt < LIVE_SECONDS * 1_000 ? (
          <RealTime samples={samples} />
        ) : (
          liveLines(live.values).map((line) => <Row key={line.label} {...line} />)
        ))}
      {open ? (
        <Button kind="danger" label="Remove this watch" onPress={onRemove} />
      ) : (
        <Button kind="plain" label="Manage" onPress={() => setOpen(true)} />
      )}
    </Card>
  );
}

/** Older days don't change any more, so they load once. */
const isRecent = (day: string) => dayOf(new Date(Date.now() - 86_400_000)) <= day;

function DayCard({
  day,
  labels,
  onChange,
  version,
}: {
  day: Day;
  labels: Label[];
  onChange: () => Promise<void>;
  version: number;
}) {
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
        <Heading>{dayName(day.day)}</Heading>
      </Side>
      <Labels day={day.day} labels={labels} onChange={onChange} />
      <PhoneDay day={day.day} version={isRecent(day.day) ? version : 0} />
      {Object.keys(day.streams).length === 0 ? (
        <Quiet>Nothing from the watch yet.</Quiet>
      ) : (
        <>
          <Group>Recorded all day</Group>
          {allDay.map(row)}
          <Group>Only when you measure it on the watch</Group>
          {measured.map(row)}
        </>
      )}
      {also.length > 0 && <Group>Also stored</Group>}
      {also.map(row)}
    </Card>
  );
}

/** Shows a code the way the watch does, with a dash in the middle. */
function asCode(typed: string) {
  const plain = typed
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  return plain.length > 4 ? `${plain.slice(0, 4)}-${plain.slice(4)}` : plain;
}

function Pair({ onPaired, onCancel }: { onPaired: () => Promise<void>; onCancel?: () => void }) {
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  async function pair() {
    setBusy(true);
    setProblem('');
    try {
      await pairWatch(code);
      await onPaired();
    } catch (error) {
      setProblem(messageOf(error));
      setBusy(false);
    }
  }

  return (
    <Card>
      <Heading>Pair a watch</Heading>
      <Quiet>Open Bodystream on the watch and press Pair with phone. Type the code it shows.</Quiet>
      <Field
        label="Code"
        big
        value={code}
        onChangeText={(typed) => setCode(asCode(typed))}
        autoCapitalize="characters"
        placeholder="ABCD-EFGH"
      />
      <Quiet>
        Only use a code from a watch in your hand. That watch can then add data to your account.
      </Quiet>
      <Problem>{problem}</Problem>
      <Button label={busy ? 'Pairing' : 'Pair'} onPress={pair} disabled={busy || code.length < 9} />
      {onCancel && <Button kind="plain" label="Cancel" onPress={onCancel} />}
    </Card>
  );
}

async function signOut() {
  await endVisit().catch(() => undefined);
  await forgetTracking().catch(() => undefined);
  await forgetSparky().catch(() => undefined);
  await auth.signOut();
}

function Account({ email }: { email: string }) {
  const [deleting, setDeleting] = useState(false);
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState('');

  async function deleteAll() {
    try {
      const { error } = await auth.deleteUser({ password });
      if (error) setProblem(error.message || `The server answered ${error.status}`);
      else await signOut();
    } catch {
      setProblem("Can't reach the server");
    }
  }

  return (
    <Card>
      <Heading>Account</Heading>
      <Quiet>
        {email} on {getServer()}
      </Quiet>
      <Button kind="plain" label="Sign out" onPress={() => void signOut()} />
      {deleting ? (
        <>
          <Quiet>
            This deletes your account and everything your watch ever sent. There is no way back.
          </Quiet>
          <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry />
          <Problem>{problem}</Problem>
          <Button
            kind="danger"
            label="Delete everything"
            onPress={deleteAll}
            disabled={password === ''}
          />
          <Button kind="plain" label="Keep my account" onPress={() => setDeleting(false)} />
        </>
      ) : (
        <Button kind="danger" label="Delete account and data" onPress={() => setDeleting(true)} />
      )}
    </Card>
  );
}
