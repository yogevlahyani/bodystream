import type { LiveMessage } from '@bodystream/live';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Dimensions, Linking, Modal, StyleSheet, View } from 'react-native';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { getShape, type Live, saveShape, type Shape } from './api';
import { getServer } from './auth';
import type { LiveData } from './liveStream';
import { trained, withSparky } from './sparky';
import { color, FullScreen, Problem, TitleBar } from './ui';

/** A watch that sends every sample does so several times a second. */
const QUIET_MILLIS = 5_000;
/** After this long, SparkyFitness may know something new. */
const OLD_MILLIS = 10 * 60_000;

/** Of the body on the main page: most of the screen, with the first card looking out under it. */
export const BODY_HEIGHT = Math.round(Math.min(700, Dimensions.get('window').height * 0.7));

interface Props {
  owner: string;
  live: Live[];
  subscribe: LiveData['subscribe'];
  breathing: LiveData['breathing'];
}

/** The body, and the whole screen for it when somebody wants to look closer or change the shape. */
export function Body({
  on,
  changes,
  onTouch,
  ...props
}: Props & {
  /** False while nobody can see it. */
  on: boolean;
  /** Goes up when the shape may have changed elsewhere. */
  changes: number;
  /** True while a finger is on it. */
  onTouch: (touched: boolean) => void;
}) {
  const [open, setOpen] = useState<'look' | 'edit'>();
  /** And here, when it may have changed on the whole screen. */
  const [closed, setClosed] = useState(0);
  const close = () => {
    setOpen(undefined);
    setClosed((old) => old + 1);
  };
  return (
    <>
      <View
        testID="body"
        style={styles.small}
        onTouchStart={() => onTouch(true)}
        onTouchEnd={({ nativeEvent }) => nativeEvent.touches.length === 0 && onTouch(false)}
        onTouchCancel={() => onTouch(false)}
      >
        <BodyPage
          {...props}
          query="?small"
          on={on && !open}
          changes={changes + closed}
          onOpen={setOpen}
        />
      </View>
      <Modal visible={open !== undefined} animationType="slide" onRequestClose={close}>
        <SafeAreaProvider initialMetrics={initialWindowMetrics}>
          <FullScreen>
            <View style={styles.bar}>
              <TitleBar action={{ label: 'Close', sign: '×', onPress: close }}>Your body</TitleBar>
            </View>
            <BodyPage {...props} query={open === 'edit' ? '?edit' : ''} on />
          </FullScreen>
        </SafeAreaProvider>
      </Modal>
    </>
  );
}

type FromPage =
  | { type: 'ready' }
  | { type: 'save'; shape: Shape }
  | { type: 'open'; edit: boolean }
  | { type: 'free'; areas: Area[] };

/** Where it starts, from the left and from the top, and how wide and high it is. */
type Area = [x: number, y: number, width: number, height: number];

/** The server's page draws the body. It gets the values from here, and never the login. */
function BodyPage({
  owner,
  live,
  subscribe,
  breathing,
  query,
  on,
  changes = 0,
  onOpen,
}: Props & {
  query: string;
  /** False while nobody can see it. */
  on: boolean;
  changes?: number;
  onOpen?: (what: 'look' | 'edit') => void;
}) {
  const page = useRef<WebView<object>>(null);
  const ready = useRef(false);
  const heardAt = useRef(0);
  const shaped = useRef({ at: 0, changes: 0 });
  const [problem, setProblem] = useState('');
  const [free, setFree] = useState<Area[]>([]);
  const home = `${getServer()}/body/`;
  const origin = originOf(home);

  const say = useCallback((message: object) => {
    if (ready.current) page.current?.postMessage(JSON.stringify(message));
  }, []);

  const sendShape = useCallback(async () => {
    setProblem('');
    shaped.current = { at: Date.now(), changes };
    const kept = await getShape();
    const shape = await withSparky(owner, kept).catch((error: Error) => {
      setProblem(error.message);
      return kept;
    });
    ready.current = true;
    say({ type: 'shape', shape });
    const sets = await trained(owner);
    if (sets) say({ type: 'muscles', sets });
  }, [changes, owner, say]);

  useEffect(() => {
    if (!on) return;
    say({ type: 'pause', paused: false });
    const stop = subscribe((message) => {
      heardAt.current = Date.now();
      say({ type: 'live', message, breathing: breathing.get(message.watch)?.rate ?? null });
    });
    return () => {
      stop();
      say({ type: 'pause', paused: true });
    };
  }, [breathing, on, say, subscribe]);
  useEffect(() => {
    if (!on || !ready.current) return;
    if (shaped.current.changes !== changes || Date.now() - shaped.current.at > OLD_MILLIS)
      void sendShape().catch(() => undefined);
  }, [changes, on, sendShape]);
  // An older watch app sends only its newest values, every few seconds.
  useEffect(() => {
    if (!on || Date.now() - heardAt.current < QUIET_MILLIS) return;
    for (const watch of live)
      if (watch.recording && !watch.paused && watch.ageSeconds < QUIET_MILLIS / 1_000)
        say({ type: 'live', message: asMessage(watch), breathing: null });
  }, [live, on, say]);

  const listen = async ({ nativeEvent }: WebViewMessageEvent) => {
    // Android gives only the origin of the page here, and an old WebView its whole address.
    if (originOf(nativeEvent.url) !== origin) return;
    const said = JSON.parse(nativeEvent.data) as FromPage;
    if (said.type === 'open') return onOpen?.(said.edit ? 'edit' : 'look');
    if (said.type === 'free') return setFree(said.areas);
    try {
      if (said.type === 'ready') return await sendShape();
      await saveShape(said.shape);
      say({ type: 'saved', problem: null });
    } catch (error) {
      const words = error instanceof Error ? error.message : String(error);
      if (said.type === 'save') say({ type: 'saved', problem: words });
      else setProblem(words);
    }
  };

  return (
    <>
      {problem !== '' && (
        <View style={styles.bar}>
          <Problem>{problem}</Problem>
        </View>
      )}
      <View style={styles.whole}>
        <WebView<object>
          ref={page}
          style={styles.page}
          source={{ uri: home + query }}
          originWhitelist={['*']}
          setSupportMultipleWindows={false}
          overScrollMode="never"
          // Android then never takes a finger away from it to scroll what is around it.
          nestedScrollEnabled={free.length > 0}
          onShouldStartLoadWithRequest={({ url }) => {
            if (url.startsWith(home)) return true;
            void Linking.openURL(url).catch(() => undefined);
            return false;
          }}
          onMessage={(event) => void listen(event)}
          onError={() => setProblem("Can't reach the server")}
          onHttpError={({ nativeEvent }) =>
            setProblem(
              nativeEvent.statusCode === 404
                ? 'This server is older than the app and has no body yet.'
                : `The server answered ${nativeEvent.statusCode}`,
            )
          }
        />
        {/* Beside the body, nothing of the page gets the finger, and so it scrolls. */}
        {free.map(([left, top, width, height]) => (
          <View
            key={`${left} ${top}`}
            testID="free"
            collapsable={false}
            style={[styles.free, { left, top, width, height }]}
          />
        ))}
      </View>
    </>
  );
}

/** Written like a browser writes it. */
const originOf = (url: string) =>
  /^https?:\/\/[^/]+/i
    .exec(url)?.[0]
    .toLowerCase()
    .replace(/^(https:.*):443$|^(http:.*):80$/, '$1$2');

function asMessage({ id, ageSeconds, values }: Live): LiveMessage {
  const at = Math.round(Date.now() - ageSeconds * 1_000);
  return {
    watch: id,
    sentAt: at,
    clock: null,
    streams: Object.fromEntries(
      Object.entries(values).map(([name, value]) => [name, [[at, ...value]]]),
    ),
  };
}

const styles = StyleSheet.create({
  small: {
    height: BODY_HEIGHT,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: color.card,
  },
  bar: { paddingHorizontal: 16, paddingVertical: 8 },
  whole: { flex: 1 },
  free: { position: 'absolute' },
  page: { flex: 1, backgroundColor: 'transparent' },
});
