import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { openLive } from './api';
import { type LiveMessage, Samples } from '@bodystream/live';

const RETRY_MILLIS = 2_000;
/** The server gives a sign of life every 5 seconds. */
const SILENT_MILLIS = 12_000;

/** Reads the open connection until it ends, and calls [take] for each message. */
export async function readLive(take: (message: LiveMessage) => void, signal: AbortSignal) {
  const ended = new AbortController();
  const stop = () => ended.abort();
  signal.addEventListener('abort', stop);
  let silent = setTimeout(stop, SILENT_MILLIS);
  try {
    const reader = (await openLive(ended.signal)).getReader();
    ended.signal.addEventListener('abort', () => void reader.cancel().catch(() => undefined));
    const decoder = new TextDecoder();
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      clearTimeout(silent);
      silent = setTimeout(stop, SILENT_MILLIS);
      const parts = (text + decoder.decode(value, { stream: true })).split('\n\n');
      text = parts.pop()!;
      for (const part of parts)
        if (part.startsWith('data: ')) take(JSON.parse(part.slice(6)) as LiveMessage);
    }
  } finally {
    clearTimeout(silent);
    signal.removeEventListener('abort', stop);
    ended.abort();
  }
}

/** The live samples of each watch, by its id, while the app is on screen. */
export function useLive(): Map<string, Samples> {
  const watches = useRef(new Map<string, Samples>());
  const [, setCount] = useState(0);

  useLiveMessages(
    useCallback((message) => {
      const known = watches.current.get(message.watch);
      const samples = known ?? new Samples();
      samples.add(message);
      if (known) return;
      watches.current.set(message.watch, samples);
      setCount((count) => count + 1);
    }, []),
  );

  return watches.current;
}

/** Keeps the connection open while the app is on screen. Each message goes to [take]. */
export function useLiveMessages(take: (message: LiveMessage) => void) {
  useEffect(() => {
    let open: AbortController | undefined;
    const start = async () => {
      const mine = (open = new AbortController());
      for (;;) {
        // No connection is no news: the values just stop moving, and it tries again.
        await readLive(take, mine.signal).catch(() => undefined);
        if (mine.signal.aborted) return;
        await new Promise<void>((done) => {
          const timer = setTimeout(done, RETRY_MILLIS);
          mine.signal.addEventListener('abort', () => {
            clearTimeout(timer);
            done();
          });
        });
      }
    };
    void start();
    const subscription = AppState.addEventListener('change', (state) => {
      open?.abort();
      if (state === 'active') void start();
    });
    return () => {
      open?.abort();
      subscription.remove();
    };
  }, [take]);
}
