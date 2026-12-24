import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import * as api from '../src/api';
import { auth } from '../src/auth';
import { Home } from '../src/Home';

jest.mock('../src/auth', () => ({
  getServer: () => 'https://test',
  auth: { signOut: jest.fn(), deleteUser: jest.fn() },
}));
jest.mock('../src/api');

const mocked = jest.mocked(api);
const watch = {
  id: 'watch-1',
  name: 'Galaxy Watch Ultra',
  lastSeenAt: new Date().toISOString(),
  revokedAt: null,
};

beforeEach(() => {
  jest.resetAllMocks();
  mocked.getDevices.mockResolvedValue([
    watch,
    { ...watch, id: 'old', name: 'Old', revokedAt: 'x' },
  ]);
  mocked.getDays.mockResolvedValue([
    { day: '2026-12-25', bytes: 21_400_000, streams: { ppg: 25 * 3600 * 8 } },
  ]);
});

test('shows what arrived and the watches that can still send', async () => {
  await render(<Home email="me@example.com" />);
  expect(await screen.findByText('8 h 0 min')).toBeTruthy();
  expect(screen.getByText('21.4 MB stored')).toBeTruthy();
  expect(screen.getByText('Galaxy Watch Ultra')).toBeTruthy();
  expect(screen.queryByText('Old')).toBeNull();
});

test('pairs with the code from the watch, and says when it is wrong', async () => {
  const user = userEvent.setup();
  await render(<Home email="me@example.com" />);
  mocked.pairWatch.mockRejectedValueOnce(new Error('That code is not right, or it ran out'));
  await user.type(screen.getByLabelText('Code'), 'ABCD-2345');
  await user.press(screen.getByRole('button', { name: 'Pair' }));
  expect(await screen.findByText('That code is not right, or it ran out')).toBeTruthy();

  mocked.pairWatch.mockResolvedValueOnce();
  await user.press(screen.getByRole('button', { name: 'Pair' }));
  expect(await screen.findByText(/^Done/)).toBeTruthy();
  expect(mocked.pairWatch).toHaveBeenLastCalledWith('ABCD-2345');
});

test('removes a watch only after asking', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const user = userEvent.setup();
  await render(<Home email="me@example.com" />);
  await user.press(await screen.findByRole('button', { name: 'Remove' }));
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
