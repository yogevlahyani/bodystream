import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, RefreshControl } from 'react-native';
import {
  type Averages,
  type Day,
  type Device,
  getAverages,
  getDays,
  getDevices,
  getLive,
  type Live,
} from './api';
import { BODY_HEIGHT } from './Body';
import { daysAgo, lacksBodySensors, messageOf } from './format';
import { History } from './History';
import { useLive } from './liveStream';
import { Night } from './Night';
import { Now, Warnings } from './Now';
import { Pair, Settings } from './Settings';
import { sendTracking } from './tracking';
import { Hideable, Notice, Page, Problem, Quiet, Tabs, TitleBar } from './ui';

const TABS = ['Now', 'History', 'Settings'] as const;
type Tab = (typeof TABS)[number];

const LIVE_EVERY = 2_000;
const REST_EVERY = 10_000;
/** The phone's own part, and today's averages. */
const SLOW_EVERY = 60_000;
/** Minutes in a row of today's averages. */
const EVERY = 15;

const active = (devices: Device[]) => devices.filter((device) => !device.revokedAt);

export function Home({ email }: { email: string }) {
  const [tab, setTab] = useState<Tab>('Now');
  const now = tab === 'Now';
  /** The page for the night, on the whole screen. It opens from the settings. */
  const [night, setNight] = useState(false);
  /** While a night runs, with nothing else on the screen. */
  const [dark, setDark] = useState(false);
  const [devices, setDevices] = useState<Device[]>();
  const [latest, setLatest] = useState<Day>();
  const [today, setToday] = useState<{ from: Date; averages: Averages }>();
  const [live, setLive] = useState<Live[]>([]);
  // The watch sends every sample only while somebody looks.
  const data = useLive(now);
  /** Goes up when there may be more of today. */
  const [version, setVersion] = useState(0);
  /** How often somebody left the settings. */
  const [settled, setSettled] = useState(0);
  const [bodyShown, setBodyShown] = useState(true);
  const [bodyTouched, setBodyTouched] = useState(false);
  const [problem, setProblem] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const slowAt = useRef(0);

  const load = useCallback(
    async (everything = false) => {
      const slow = everything || Date.now() - slowAt.current >= SLOW_EVERY;
      if (slow) {
        slowAt.current = Date.now();
        // What can't be sent now stays on the phone until the next time.
        await sendTracking(email).catch(() => undefined);
        setVersion((old) => old + 1);
      }
      try {
        const [newDays, newDevices] = await Promise.all([getDays(1), getDevices()]);
        setLatest(newDays[0]);
        setDevices(active(newDevices));
        setProblem('');
      } catch (error) {
        setProblem(messageOf(error));
      }
      if (!slow) return;
      const from = daysAgo(0);
      // Without them the cards just show less.
      const averages = await getAverages(from, daysAgo(-1), EVERY).catch(() => undefined);
      if (averages) setToday({ from, averages });
    },
    [email],
  );

  // Everything again now and then, and the live values every 2 seconds, while the app is open.
  useEffect(() => {
    if (dark) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loadedAt = 0;
    let round = 0;
    const tick = async (mine: number) => {
      if (Date.now() - loadedAt >= REST_EVERY) {
        loadedAt = Date.now();
        await load();
      }
      // A failure here is no news: the values just stop being live.
      const newLive = now ? await getLive().catch((): Live[] => []) : [];
      if (mine !== round) return;
      if (now) setLive(newLive);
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
  }, [dark, load, now]);

  // SparkyFitness may have been connected there, and then the body has a new shape.
  useEffect(() => {
    if (tab !== 'Settings') return;
    return () => setSettled((old) => old + 1);
  }, [tab]);

  // Android's back button goes one step back first, and doesn't end a night.
  useEffect(() => {
    if (now) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (night) setNight(dark);
      else setTab('Now');
      return true;
    });
    return () => back.remove();
  }, [dark, night, now]);

  const refresh = async () => {
    setRefreshing(true);
    await load(true);
    setRefreshing(false);
  };
  // Pulling the body down tilts it, and must not load the page again.
  const refreshControl = (
    <RefreshControl refreshing={refreshing} onRefresh={refresh} enabled={!bodyTouched} />
  );

  // The watch itself says what is wrong, or the heart rate has started to come in.
  const explained = live.some(({ problem, values }) => problem || values['heart_rate']);
  // The watch asks every few seconds whether it was let in, and only then is it in the list.
  const waitForWatch = async () => {
    const known = devices?.map((device) => device.id) ?? [];
    for (let tries = 0; tries < 10; tries++) {
      if (active(await getDevices()).some((device) => !known.includes(device.id)))
        return await load();
      await new Promise((resolve) => setTimeout(resolve, 1_500));
    }
    throw new Error("The watch hasn't answered. Is Bodystream still open on it?");
  };

  return (
    <Tabs names={TABS} shown={tab} onShow={setTab} bar={!night} dark={dark}>
      <Hideable hidden={!now}>
        <Page
          refreshControl={refreshControl}
          onScroll={({ nativeEvent }) => setBodyShown(nativeEvent.contentOffset.y < BODY_HEIGHT)}
        >
          <TitleBar>Bodystream</TitleBar>
          <Problem>{problem}</Problem>
          {devices?.length === 0 && <Pair onPaired={waitForWatch} />}
          {devices?.map((device) => (
            <Warnings
              key={device.id}
              device={device}
              live={live.find(({ id }) => id === device.id)}
            />
          ))}
          {latest && lacksBodySensors(latest) && !explained && (
            <Notice>
              Only movement sensors came through. Heart, light, skin temperature, ECG and oxygen
              need Samsung's developer mode on the watch. Press Record there and see what it says.
            </Notice>
          )}
          {devices && devices.length > 0 && (
            <Now
              owner={email}
              devices={devices}
              live={live}
              data={data}
              today={{ from: today?.from ?? daysAgo(0), every: EVERY, averages: today?.averages }}
              on={now}
              bodyOn={bodyShown}
              changes={settled}
              onTouchBody={setBodyTouched}
            />
          )}
          {devices && devices.length > 0 && devices.every(({ lastSeenAt }) => !lastSeenAt) && (
            <Quiet>No data yet. Press Record on the watch. It sends every half hour.</Quiet>
          )}
        </Page>
      </Hideable>
      {tab === 'History' && <History refreshControl={refreshControl} version={version} />}
      {night && <Night dark={dark} onDark={setDark} onClose={() => setNight(false)} />}
      {tab === 'Settings' && !night && (
        <Page>
          <TitleBar>Settings</TitleBar>
          <Problem>{problem}</Problem>
          <Settings
            email={email}
            devices={devices ?? []}
            onPaired={waitForWatch}
            onChange={() => load(true)}
            onNight={() => setNight(true)}
          />
        </Page>
      )}
    </Tabs>
  );
}
