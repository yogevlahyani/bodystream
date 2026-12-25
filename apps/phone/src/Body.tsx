import type { LiveMessage } from '@bodystream/live';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Modal, StyleSheet, View } from 'react-native';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { getShape, type Live, saveShape, type Shape } from './api';
import { getServer } from './auth';
import { useLiveMessages } from './liveStream';
import { trained, withSparky } from './sparky';
import { Button, Card, FullScreen, Heading, Problem, Quiet, TitleBar } from './ui';

/** A watch that sends every sample does so several times a second. */
const QUIET_MILLIS = 5_000;

export function BodyCard({ owner, live }: { owner: string; live: Live[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <Heading>Your body</Heading>
      <Quiet>In 3D, in your shape, with what the watch measures now.</Quiet>
      <Button label="Open" onPress={() => setOpen(true)} />
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <SafeAreaProvider initialMetrics={initialWindowMetrics}>
          <Body owner={owner} live={live} onClose={() => setOpen(false)} />
        </SafeAreaProvider>
      </Modal>
    </Card>
  );
}

type FromPage = { type: 'ready' } | { type: 'save'; shape: Shape };

/** The server's page draws the body. It gets the values from here, and never the login. */
export function Body({
  owner,
  live,
  onClose,
}: {
  owner: string;
  live: Live[];
  onClose: () => void;
}) {
  const page = useRef<WebView<object>>(null);
  const ready = useRef(false);
  const heardAt = useRef(0);
  const [problem, setProblem] = useState('');
  const home = `${getServer()}/body/`;
  const origin = originOf(home);

  const say = useCallback((message: object) => {
    if (ready.current) page.current?.postMessage(JSON.stringify(message));
  }, []);

  useLiveMessages(
    useCallback(
      (message: LiveMessage) => {
        heardAt.current = Date.now();
        say({ type: 'live', message });
      },
      [say],
    ),
  );
  // An older watch app sends only its newest values, every few seconds.
  useEffect(() => {
    if (Date.now() - heardAt.current < QUIET_MILLIS) return;
    for (const watch of live)
      if (watch.recording && watch.ageSeconds < QUIET_MILLIS / 1_000)
        say({ type: 'live', message: asMessage(watch) });
  }, [live, say]);

  const listen = async ({ nativeEvent }: WebViewMessageEvent) => {
    // Android gives only the origin of the page here, and an old WebView its whole address.
    if (originOf(nativeEvent.url) !== origin) return;
    const said = JSON.parse(nativeEvent.data) as FromPage;
    try {
      if (said.type === 'save') {
        await saveShape(said.shape);
        say({ type: 'saved', problem: null });
      } else {
        const kept = await getShape();
        const shape = await withSparky(owner, kept).catch((error: Error) => {
          setProblem(error.message);
          return kept;
        });
        ready.current = true;
        say({ type: 'shape', shape });
        const sets = await trained(owner);
        if (sets) say({ type: 'muscles', sets });
      }
    } catch (error) {
      const words = error instanceof Error ? error.message : String(error);
      if (said.type === 'save') say({ type: 'saved', problem: words });
      else setProblem(words);
    }
  };

  return (
    <FullScreen>
      <View style={styles.bar}>
        <TitleBar action={{ label: 'Close', sign: '×', onPress: onClose }}>Your body</TitleBar>
        <Problem>{problem}</Problem>
      </View>
      <WebView<object>
        ref={page}
        style={styles.page}
        source={{ uri: home }}
        originWhitelist={['*']}
        setSupportMultipleWindows={false}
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
    </FullScreen>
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
  bar: { paddingHorizontal: 16, paddingBottom: 8 },
  page: { flex: 1, backgroundColor: 'transparent' },
});
