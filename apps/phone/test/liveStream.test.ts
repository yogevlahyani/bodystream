import * as api from '../src/api';
import { readLive } from '../src/liveStream';
import type { LiveMessage } from '@bodystream/live';

jest.mock('../src/api');

const message = (sentAt: number): LiveMessage => ({
  watch: 'w',
  sentAt,
  clock: 0,
  streams: { ppg: [[sentAt, 1]] },
});
const text = (...parts: string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
      controller.close();
    },
  });

test('puts messages together however the network cuts them', async () => {
  const [one, two, three] = [1, 2, 3].map((i) => `data: ${JSON.stringify(message(i))}\n\n`);
  const all = `:\n\n${one}${two}:\n\n${three}`;
  jest
    .mocked(api.openLive)
    .mockResolvedValue(
      text(all.slice(0, 20), all.slice(20, 21), all.slice(21, 200), all.slice(200)) as never,
    );
  const taken: LiveMessage[] = [];
  await readLive((got) => taken.push(got), new AbortController().signal);
  expect(taken).toEqual([message(1), message(2), message(3)]);
});

test('gives up on a connection that went silent', async () => {
  jest.useFakeTimers();
  let connection: AbortSignal | undefined;
  jest.mocked(api.openLive).mockImplementation((signal) => {
    connection = signal;
    return new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(new Error('stopped'))),
    );
  });
  const reading = readLive(() => undefined, new AbortController().signal);
  const ended = expect(reading).rejects.toThrow('stopped');
  await jest.advanceTimersByTimeAsync(11_000);
  expect(connection!.aborted).toBe(false);
  await jest.advanceTimersByTimeAsync(2_000);
  await ended;
  jest.useRealTimers();
});
