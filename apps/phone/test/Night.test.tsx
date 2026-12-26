import { act, render, screen } from '@testing-library/react-native';
import { useKeepAwake } from 'expo-keep-awake';
import { Share } from 'react-native';
// @ts-expect-error Only the mock has it.
import { said as posted } from 'react-native-webview';
import * as api from '../src/api';
import { keepReading } from '../src/liveStream';
import { Night } from '../src/Night';

jest.mock('../src/auth', () => ({ getServer: () => 'https://test' }));
jest.mock('../src/api');
jest.mock('../src/liveStream');

const mocked = jest.mocked(api);
const said = () => jest.mocked(posted).mock.calls.map(([text]: string[]) => JSON.parse(text!));
const page = () => screen.getByTestId('page', { includeHiddenElements: true });
const fromPage = (message: object, url = 'https://test') =>
  act(async () =>
    page().props['onMessage']({ nativeEvent: { url, data: JSON.stringify(message) } }),
  );
const onDark = jest.fn();
const onClose = jest.fn();
const watch = (id: string, ageSeconds: number, battery: number): api.Live => ({
  id,
  ageSeconds,
  recording: true,
  problem: null,
  values: { watch: [battery, 0, 0, 0, 30] },
});

beforeEach(() => jest.resetAllMocks());

test('asks the server for the page, and never gives it the login', async () => {
  mocked.getLive.mockResolvedValue([watch('old', 900, 12), watch('new', 3, 83)]);
  await render(<Night dark={false} onDark={onDark} onClose={onClose} />);
  expect(page().props['source']).toEqual({ uri: 'https://test/night/' });
  expect(page().props['mediaPlaybackRequiresUserAction']).toBe(false);
  await fromPage({ type: 'ask', id: 1 });
  const value = { recording: true, battery: 83, charging: false };
  expect(said()).toEqual([{ type: 'answer', id: 1, value }]);
  await fromPage({ type: 'ask', id: 2 }, 'https://other');
  expect(said()).toHaveLength(1);
});

test('passes the vibration on, and what went wrong', async () => {
  mocked.vibrate.mockResolvedValueOnce(true);
  await render(<Night dark={false} onDark={onDark} onClose={onClose} />);
  await fromPage({ type: 'vibrate', id: 1, strength: 80 });
  expect(mocked.vibrate).toHaveBeenCalledWith(80);
  mocked.vibrate.mockRejectedValueOnce(new Error('The server answered 500'));
  await fromPage({ type: 'vibrate', id: 2, strength: 80 });
  expect(said()).toEqual([
    { type: 'answer', id: 1, value: true },
    { type: 'answer', id: 2, problem: 'The server answered 500' },
  ]);
});

test('listens slowly while the page wants it, and no longer', async () => {
  const { unmount } = await render(<Night dark={false} onDark={onDark} onClose={onClose} />);
  await fromPage({ type: 'listen', on: true });
  const [take, signal, every] = jest.mocked(keepReading).mock.calls[0]!;
  expect(every).toBe(5_000);
  const message = { watch: 'w', sentAt: 1, clock: 0, streams: {} };
  take(message);
  expect(said()).toEqual([{ type: 'live', message }]);
  await fromPage({ type: 'listen', on: false });
  expect(signal.aborted).toBe(true);
  await fromPage({ type: 'listen', on: true });
  await unmount();
  expect(jest.mocked(keepReading).mock.calls[1]![1].aborted).toBe(true);
});

test('keeps the screen on during a night, and only then', async () => {
  const { rerender } = await render(<Night dark={false} onDark={onDark} onClose={onClose} />);
  await fromPage({ type: 'dark', on: true });
  expect(onDark).toHaveBeenLastCalledWith(true);
  expect(useKeepAwake).not.toHaveBeenCalled();
  await rerender(<Night dark onDark={onDark} onClose={onClose} />);
  expect(useKeepAwake).toHaveBeenCalled();
  // A page that starts again is on its first screen.
  await act(async () => page().props['onLoadStart']());
  expect(onDark).toHaveBeenLastCalledWith(false);
});

test('lets the person choose where a copy goes, and says when the server is too old', async () => {
  const share = jest
    .spyOn(Share, 'share')
    .mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  await render(<Night dark={false} onDark={onDark} onClose={onClose} />);
  await fromPage({ type: 'copy', text: '{}' });
  expect(share).toHaveBeenCalledWith({ message: '{}' });
  await act(async () => page().props['onHttpError']({ nativeEvent: { statusCode: 404 } }));
  expect(screen.getByRole('alert')).toHaveTextContent(/older than the app/);
});
