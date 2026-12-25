import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { Alert, AppState, Platform } from 'react-native';
import { phoneUse } from '../modules/phone-use';
import * as api from '../src/api';
import { auth } from '../src/auth';
import { Home } from '../src/Home';
import * as tracking from '../src/tracking';

jest.mock('../src/auth', () => ({
  getServer: () => 'https://test',
  auth: { signOut: jest.fn(), deleteUser: jest.fn() },
}));
jest.mock('../src/api');
jest.mock('../src/tracking', () => ({
  getTracking: jest.fn(),
  sendTracking: jest.fn(),
  endVisit: jest.fn(),
  forgetTracking: jest.fn(),
  setPhoneUse: jest.fn(),
}));
jest.mock('../modules/phone-use', () => ({
  phoneUse: { isAllowed: jest.fn(), openSettings: jest.fn() },
}));

const mocked = jest.mocked(api);
const watch = {
  id: 'watch-1',
  name: 'Galaxy Watch Ultra',
  lastSeenAt: new Date().toISOString(),
  revokedAt: null,
};

const off: tracking.Tracking = {
  owner: 'me@example.com',
  phoneUse: false,
  sentUntil: 0,
  places: [],
  here: null,
  movedAt: 0,
  waiting: [],
};
const night = +new Date(2026, 11, 25, 0, 30);

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() } as never);
  mocked.getDevices.mockResolvedValue([
    watch,
    { ...watch, id: 'old', name: 'Old', revokedAt: 'x' },
  ]);
  mocked.getDays.mockResolvedValue([
    {
      day: '2026-12-25',
      bytes: 21_400_000,
      streams: { ppg: 25 * 3600 * 8 },
      recordings: { ppg: [{ from: night, to: night + 8 * 3_600_000, count: 25 * 3600 * 8 }] },
    },
  ]);
  mocked.getLabels.mockResolvedValue([]);
  mocked.getLive.mockResolvedValue([]);
  mocked.getActivity.mockResolvedValue([]);
  Platform.OS = 'android';
  jest.mocked(tracking.sendTracking).mockResolvedValue();
  jest.mocked(tracking.endVisit).mockResolvedValue();
  jest.mocked(tracking.forgetTracking).mockResolvedValue();
  jest.mocked(tracking.getTracking).mockResolvedValue(off);
});

test('shows what arrived, what is missing, and the watches that can still send', async () => {
  await render(<Home email="me@example.com" />);
  expect(await screen.findByLabelText('Light signal: 8 h 0 min')).toBeTruthy();
  expect(screen.getByLabelText('ECG: nothing')).toBeTruthy();
  expect(screen.getByText('21.4 MB')).toBeTruthy();
  expect(screen.getByText('Galaxy Watch Ultra')).toBeTruthy();
  expect(screen.queryByText('Old')).toBeNull();
  expect(screen.queryByText(/Only movement sensors/)).toBeNull();
});

test('opens a sensor to show when it recorded', async () => {
  const user = userEvent.setup();
  await render(<Home email="me@example.com" />);
  await user.press(await screen.findByRole('button', { name: /^Light signal/ }));
  expect(screen.getByText('00:30 – 08:30')).toBeTruthy();
});

test('shows live values, and why a sensor is silent', async () => {
  mocked.getLive.mockResolvedValue([
    {
      id: 'watch-1',
      ageSeconds: 1,
      recording: true,
      problem: 'Turn on developer mode',
      values: { heart_rate: [61, 1] },
    },
  ]);
  await render(<Home email="me@example.com" />);
  expect(await screen.findByText('Live')).toBeTruthy();
  expect(screen.getByLabelText('Heart rate: 61 bpm')).toBeTruthy();
  expect(screen.getByText(/Turn on developer mode/)).toBeTruthy();
});

test('shows every sample while the connection is open, and how far behind it is', async () => {
  mocked.getLive.mockResolvedValue([
    { id: 'watch-1', ageSeconds: 1, recording: true, problem: null, values: {} },
  ]);
  mocked.serverAhead.mockReturnValue(0);
  const sentAt = Date.now() - 200;
  const ppg = Array.from({ length: 25 }, (_, i) => [sentAt - 960 + i * 40, 2_000_000 + i, 0]);
  const message = {
    watch: 'watch-1',
    sentAt,
    clock: 0,
    streams: { ppg, heart_rate: [[sentAt, 63, 1]] },
  };
  mocked.openLive.mockImplementation(
    async () =>
      new ReadableStream({
        start: (controller) =>
          controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(message)}\n\n`)),
      }) as never,
  );
  const user = userEvent.setup();
  await render(<Home email="me@example.com" />);
  expect(await screen.findByLabelText('Heart rate: 63 bpm')).toBeTruthy();
  await user.press(screen.getByRole('button', { name: /^Behind your watch: 1\.\d s/ }));
  expect(screen.getByText('25.0 a second')).toBeTruthy();
});

test('says plainly that the watch stopped recording', async () => {
  mocked.getLive.mockResolvedValue([
    { id: 'watch-1', ageSeconds: 3_000, recording: false, problem: null, values: {} },
  ]);
  await render(<Home email="me@example.com" />);
  expect(await screen.findByText(/isn't recording/)).toBeTruthy();
});

test('adds a label, and gives one from the watch its name', async () => {
  const startsAt = new Date(2026, 11, 25, 7, 5, 9, 250).toISOString();
  const endsAt = new Date(2026, 11, 25, 7, 25).toISOString();
  const unnamed = { id: 'label-1', name: null, startsAt, endsAt };
  mocked.getLabels.mockResolvedValue([unnamed]);
  const user = userEvent.setup();
  await render(<Home email="me@example.com" />);

  await user.press(await screen.findByRole('button', { name: /^No name yet/ }));
  await user.type(screen.getByLabelText('What was it?'), 'Walk');
  await user.press(screen.getByRole('button', { name: 'Save' }));
  expect(mocked.saveLabel).toHaveBeenCalledWith({ ...unnamed, name: 'Walk' });

  await user.press(await screen.findByRole('button', { name: 'Add a label' }));
  await user.type(screen.getByLabelText('What was it?'), 'Nap');
  await user.type(screen.getByLabelText('Start'), '23:50');
  await user.type(screen.getByLabelText('End'), '0:20');
  await user.press(screen.getByRole('button', { name: 'Save' }));
  expect(mocked.saveLabel).toHaveBeenLastCalledWith({
    id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    name: 'Nap',
    startsAt: new Date(2026, 11, 25, 23, 50).toISOString(),
    endsAt: new Date(2026, 11, 26, 0, 20).toISOString(),
  });
});

test('phone use is off until it is turned on, and then Android has to allow it', async () => {
  const user = userEvent.setup();
  await render(<Home email="me@example.com" />);
  const toggle = await screen.findByRole('switch', { name: 'Phone use' });
  expect(toggle).not.toBeChecked();
  jest.mocked(tracking.setPhoneUse).mockResolvedValue({ ...off, phoneUse: true });
  await user.press(toggle);
  expect(tracking.setPhoneUse).toHaveBeenCalledWith('me@example.com', true);
  await user.press(await screen.findByRole('button', { name: "Open Android's settings" }));
  expect(phoneUse!.openSettings).toHaveBeenCalled();
});

test('shows phone use and places of a day, and saves a note', async () => {
  const day = (hours: number, minutes = 0) =>
    new Date(new Date().setHours(hours, minutes, 0, 0)).toISOString();
  mocked.getDays.mockResolvedValue([]);
  mocked.getActivity.mockResolvedValue([
    { kind: 'app', name: 'Maps', startsAt: day(0), endsAt: day(0, 20) },
    { kind: 'screen', name: 'On', startsAt: day(0), endsAt: day(0, 30) },
    { kind: 'place', name: 'Gym', startsAt: day(0, 5), endsAt: day(0, 50) },
  ]);
  const user = userEvent.setup();
  await render(<Home email="me@example.com" />);
  await user.press(await screen.findByRole('button', { name: 'Phone use: 30 min' }));
  expect(screen.getByText('Maps')).toBeTruthy();
  expect(screen.getByLabelText('Gym: 00:05 – 00:50')).toBeTruthy();

  await user.type(screen.getByLabelText('Write what just happened'), 'Slept badly');
  await user.press(screen.getByRole('button', { name: 'Save note' }));
  expect(mocked.sendActivity).toHaveBeenCalledWith([
    expect.objectContaining({ kind: 'note', name: 'Slept badly' }),
  ]);
});

test('says so when only the movement sensors came through', async () => {
  mocked.getDays.mockResolvedValue([
    { day: '2026-12-25', bytes: 9, streams: { gyroscope: 900 }, recordings: {} },
  ]);
  await render(<Home email="me@example.com" />);
  expect(await screen.findByText(/Only movement sensors/)).toBeTruthy();
});

test('without a watch it asks for the code, and says when it is wrong', async () => {
  mocked.getDevices.mockResolvedValue([]);
  const user = userEvent.setup();
  await render(<Home email="me@example.com" />);
  mocked.pairWatch.mockRejectedValueOnce(new Error('That code is not right, or it ran out'));
  await user.type(await screen.findByLabelText('Code'), 'abcd2345');
  await user.press(screen.getByRole('button', { name: 'Pair' }));
  expect(await screen.findByText('That code is not right, or it ran out')).toBeTruthy();
  expect(mocked.pairWatch).toHaveBeenLastCalledWith('ABCD-2345');

  mocked.pairWatch.mockResolvedValueOnce();
  mocked.getDevices.mockResolvedValue([watch]);
  await user.press(screen.getByRole('button', { name: 'Pair' }));
  expect(await screen.findByText('Galaxy Watch Ultra')).toBeTruthy();
  expect(screen.queryByLabelText('Code')).toBeNull();
});

test('with a watch, pairing another one is behind the +', async () => {
  const user = userEvent.setup();
  await render(<Home email="me@example.com" />);
  await user.press(await screen.findByRole('button', { name: 'Pair another watch' }));
  expect(screen.getByLabelText('Code')).toBeTruthy();
  await user.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByLabelText('Code')).toBeNull();
});

test('removes a watch only after asking', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const user = userEvent.setup();
  await render(<Home email="me@example.com" />);
  await user.press(await screen.findByRole('button', { name: 'Manage' }));
  await user.press(screen.getByRole('button', { name: 'Remove this watch' }));
  expect(mocked.removeDevice).not.toHaveBeenCalled();
  mocked.removeDevice.mockResolvedValueOnce();
  alert.mock.calls[0]![2]![1]!.onPress!();
  await waitFor(() => expect(mocked.removeDevice).toHaveBeenCalledWith('watch-1'));
});

test('deleting everything takes the password', async () => {
  const user = userEvent.setup();
  await render(<Home email="me@example.com" />);
  await user.press(screen.getByRole('button', { name: 'Delete account and data' }));
  await user.press(screen.getByRole('button', { name: 'Delete everything' }));
  expect(auth.deleteUser).not.toHaveBeenCalled();
  jest.mocked(auth.deleteUser).mockResolvedValueOnce({ data: null, error: null } as never);
  await user.type(screen.getByLabelText('Password'), 'secret');
  await user.press(screen.getByRole('button', { name: 'Delete everything' }));
  await waitFor(() => expect(auth.signOut).toHaveBeenCalled());
});
