import { useKeepAwake } from 'expo-keep-awake';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Share, View } from 'react-native';
import type { WebView } from 'react-native-webview';
import { getLive, vibrate } from './api';
import { messageOf } from './format';
import { keepReading } from './liveStream';
import { ServerPage } from './ServerPage';
import { Problem, TitleBar } from './ui';

/** Every few seconds is enough at night, and saves the watch's battery. */
const EVERY_MILLIS = 5_000;

type FromPage =
  | { type: 'listen'; on: boolean }
  | { type: 'ask'; id: number }
  | { type: 'vibrate'; id: number; strength: number }
  /** From the start of a night until its morning. */
  | { type: 'dark'; on: boolean }
  | { type: 'copy'; text: string };

/** The server's page for the night. It asks for what it needs from here. */
export function Night({
  dark,
  onDark,
  onClose,
}: {
  dark: boolean;
  onDark: (dark: boolean) => void;
  onClose: () => void;
}) {
  const page = useRef<WebView<object>>(null);
  const listening = useRef<AbortController>(undefined);
  const [problem, setProblem] = useState('');
  /** Goes up to load the page anew. */
  const [loads, setLoads] = useState(0);

  const say = useCallback((message: object) => {
    page.current?.postMessage(JSON.stringify(message));
  }, []);
  const listen = useCallback(
    (on: boolean) => {
      listening.current?.abort();
      if (!on) return;
      const mine = (listening.current = new AbortController());
      void keepReading((message) => say({ type: 'live', message }), mine.signal, EVERY_MILLIS);
    },
    [say],
  );
  useEffect(() => () => listen(false), [listen]);

  const answer = async (id: number, work: () => Promise<unknown>) => {
    try {
      say({ type: 'answer', id, value: await work() });
    } catch (error) {
      say({ type: 'answer', id, problem: messageOf(error) });
    }
  };

  const hear = (said: FromPage) => {
    if (said.type === 'listen') listen(said.on);
    else if (said.type === 'ask') void answer(said.id, newestWatch);
    else if (said.type === 'vibrate') void answer(said.id, () => vibrate(said.strength));
    else if (said.type === 'dark') onDark(said.on);
    else if (said.type === 'copy') void Share.share({ message: said.text }).catch(() => undefined);
  };

  return (
    <>
      {dark ? (
        <Awake />
      ) : (
        <View style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
          <TitleBar action={{ label: 'Close', sign: '×', onPress: onClose }}>Night</TitleBar>
          <Problem>{problem}</Problem>
        </View>
      )}
      <ServerPage<FromPage>
        key={loads}
        ref={page}
        path="/night/"
        missing="This server is older than the app and has no page for the night yet."
        // The sound starts hours after the last touch.
        mediaPlaybackRequiresUserAction={false}
        // Whatever was there before is gone, and the page starts on its first screen.
        onLoadStart={() => {
          listen(false);
          onDark(false);
          setProblem('');
        }}
        onSaid={hear}
        onProblem={setProblem}
        // Android ends pages when it needs their memory. The nights are kept.
        onRenderProcessGone={() => setLoads((old) => old + 1)}
      />
    </>
  );
}

function Awake() {
  useKeepAwake();
  return <StatusBar hidden />;
}

/** The watch that said something last. */
async function newestWatch() {
  const [newest] = (await getLive()).sort((a, b) => a.ageSeconds - b.ageSeconds);
  if (!newest) return null;
  const [battery, charging] = newest.values['watch'] ?? [];
  return { recording: newest.recording, battery: battery ?? null, charging: charging === 1 };
}
