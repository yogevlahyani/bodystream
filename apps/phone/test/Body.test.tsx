import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { AppState, Linking } from 'react-native';
// @ts-expect-error Only the mock has it.
import { said as posted } from 'react-native-webview';
import * as api from '../src/api';
import { BodyCard } from '../src/Body';
import { trained, withSparky } from '../src/sparky';

jest.mock('../src/auth', () => ({ getServer: () => 'https://test' }));
jest.mock('../src/api');
jest.mock('../src/sparky');
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

const mocked = jest.mocked(api);
const shape = { gender: 'other', height: 171, weight: 68, bodyFat: null, age: 41, wrist: 'left' };
const said = () => jest.mocked(posted).mock.calls.map(([text]: string[]) => JSON.parse(text!));
const page = () => screen.getByTestId('page');
const fromPage = (message: object, url = 'https://test') =>
  act(async () =>
    page().props['onMessage']({ nativeEvent: { url, data: JSON.stringify(message) } }),
  );

beforeEach(async () => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() } as never);
  mocked.getShape.mockResolvedValue(shape);
  jest.mocked(withSparky).mockImplementation(async (_owner, kept) => kept);
  jest.mocked(trained).mockResolvedValue(null);
});

const message = { watch: 'w', sentAt: 1, clock: 0, streams: { heart_rate: [[1, 61, 1]] } };
const sendsSamples = () =>
  mocked.openLive.mockImplementation(
    async () =>
      new ReadableStream({
        // After the page is ready.
        start: (controller) =>
          void setTimeout(
            () =>
              controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(message)}\n\n`)),
            300,
          ),
      }) as never,
  );

async function open(live: api.Live[] = []) {
  const shown = await render(<BodyCard owner="ann@example.com" live={live} />);
  await userEvent.setup().press(screen.getByRole('button', { name: 'Open' }));
  return shown;
}

test('gives the page the shape and the live samples, and never the login', async () => {
  sendsSamples();
  await open();
  expect(page().props['source']).toEqual({ uri: 'https://test/body/' });
  expect(posted).not.toHaveBeenCalled();
  await fromPage({ type: 'ready' });
  expect(said()).toEqual([{ type: 'shape', shape }]);
  await waitFor(() => expect(said()).toContainEqual({ type: 'live', message }));
});

test('takes the weight from SparkyFitness, and shows the last one if it fails', async () => {
  jest.mocked(withSparky).mockResolvedValueOnce({ ...shape, weight: 70 });
  await open();
  await fromPage({ type: 'ready' });
  expect(withSparky).toHaveBeenCalledWith('ann@example.com', shape);
  expect(said().at(-1)).toEqual({ type: 'shape', shape: { ...shape, weight: 70 } });
  jest.mocked(withSparky).mockRejectedValueOnce(new Error("Can't reach SparkyFitness"));
  await fromPage({ type: 'ready' });
  expect(said().at(-1)).toEqual({ type: 'shape', shape });
  expect(screen.getByRole('alert')).toHaveTextContent("Can't reach SparkyFitness");
});

test('sends the muscles after the shape', async () => {
  jest.mocked(trained).mockResolvedValue({ chest: 6 });
  await open();
  await fromPage({ type: 'ready' });
  expect(said()).toEqual([
    { type: 'shape', shape },
    { type: 'muscles', sets: { chest: 6 } },
  ]);
});

test('saves the shape for the page, and tells it what went wrong', async () => {
  await open();
  await fromPage({ type: 'ready' });
  await fromPage({ type: 'save', shape });
  expect(mocked.saveShape).toHaveBeenCalledWith(shape);
  expect(said().at(-1)).toEqual({ type: 'saved', problem: null });
  mocked.saveShape.mockRejectedValue(new Error('The server answered 500'));
  await fromPage({ type: 'save', shape });
  expect(said().at(-1)).toEqual({ type: 'saved', problem: 'The server answered 500' });
});

test('listens to no other page, and opens links outside', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue();
  await open();
  await fromPage({ type: 'save', shape }, 'https://other');
  await fromPage({ type: 'save', shape }, 'https://test.other/body/');
  expect(mocked.saveShape).not.toHaveBeenCalled();
  const asks = page().props['onShouldStartLoadWithRequest'];
  expect(asks({ url: 'https://test/body/' })).toBe(true);
  expect(asks({ url: 'https://other/' })).toBe(false);
  expect(openURL).toHaveBeenCalledWith('https://other/');
});

test('listens to the whole address too, which old phones give', async () => {
  await open();
  await fromPage({ type: 'ready' }, 'https://test/body/');
  expect(said()).toEqual([{ type: 'shape', shape }]);
});

test("shows an older watch app's newest values", async () => {
  const old = (age: number): api.Live[] => [
    { id: 'w', ageSeconds: age, recording: true, problem: null, values: { heart_rate: [64, 1] } },
  ];
  const { rerender } = await open(old(1));
  await fromPage({ type: 'ready' });
  await rerender(<BodyCard owner="ann@example.com" live={old(2)} />);
  const live = said().filter(({ type }: { type: string }) => type === 'live');
  expect(live).toHaveLength(1);
  expect(live[0].message.streams.heart_rate[0].slice(1)).toEqual([64, 1]);
  await rerender(<BodyCard owner="ann@example.com" live={old(60)} />);
  expect(said().filter(({ type }: { type: string }) => type === 'live')).toHaveLength(1);
});
