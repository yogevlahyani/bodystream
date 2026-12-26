import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { openLive } from './api';
import { LiveBreathing } from '@bodystream/breathing';
import { type LiveMessage, Samples } from '@bodystream/live';

const RETRY_MILLIS = 2_000;
/** The server gives a sign of life every 5 seconds. */
const SILENT_MILLIS = 12_000;

/** Reads the open connection until it ends, and calls [take] for each message. */
export async function readLive(
  take: (message: LiveMessage) => void,
  signal: AbortSignal,
  every?: number,
) {
  const ended = new AbortController();
  const stop = () => ended.abort();
  signal.addEventListener('abort', stop);
  let silent = setTimeout(stop, SILENT_MILLIS);
  try {
    const reader = (await openLive(ended.signal, every)).getReader();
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

type Take = (message: LiveMessage) => void;

/** Reads until it's told to stop, and connects again whenever the connection ends. */
export async function keepReading(take: Take, signal: AbortSignal, every?: number) {
  for (;;) {
    // No connection is no news: the values just stop moving, and it tries again.
    await readLive(take, signal, every).catch(() => undefined);
    if (signal.aborted) return;
    await new Promise<void>((done) => {
      const timer = setTimeout(done, RETRY_MILLIS);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        done();
      });
    });
  }
}

export interface LiveData {
  /** The last samples of each watch, by its id. */
  watches: Map<string, Samples>;
  /** The breathing rate of each watch, by its id. */
  breathing: Map<string, LiveBreathing>;
  /** Every message as it comes in, until the answer is called. */
  subscribe: (take: Take) => () => void;
}

/** What the watches send at this moment, while the app is on screen and [on]. */
export function useLive(on: boolean): LiveData {
  const watches = useRef(new Map<string, Samples>());
  const breathing = useRef(new Map<string, LiveBreathing>());
  const takers = useRef(new Set<Take>());
  const [, setCount] = useState(0);

  const take = useCallback((message: LiveMessage) => {
    const known = watches.current.get(message.watch);
    const samples = known ?? new Samples();
    samples.add(message);
    const breaths = breathing.current.get(message.watch) ?? new LiveBreathing();
    breathing.current.set(message.watch, breaths);
    breaths.add(message);
    for (const each of takers.current) each(message);
    if (known) return;
    watches.current.set(message.watch, samples);
    setCount((count) => count + 1);
  }, []);
  const subscribe = useCallback((each: Take) => {
    takers.current.add(each);
    return () => void takers.current.delete(each);
  }, []);

  useEffect(() => {
    if (!on) return;
    let open: AbortController | undefined;
    const start = () => {
      open = new AbortController();
      void keepReading(take, open.signal);
    };
    start();
    const subscription = AppState.addEventListener('change', (state) => {
      open?.abort();
      if (state === 'active') start();
    });
    return () => {
      open?.abort();
      subscription.remove();
    };
  }, [on, take]);

  return { watches: watches.current, breathing: breathing.current, subscribe };
}
