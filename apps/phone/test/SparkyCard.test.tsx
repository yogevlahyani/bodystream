import { render, screen, userEvent } from '@testing-library/react-native';
import { SparkyCard } from '../src/SparkyCard';
import * as sparky from '../src/sparky';

jest.mock('../src/sparky');
const mocked = jest.mocked(sparky);

test('connects, says what it found, and disconnects', async () => {
  mocked.sparkyAddress.mockReturnValue(null);
  const user = userEvent.setup();
  await render(<SparkyCard owner="ann@example.com" />);
  await user.press(screen.getByRole('button', { name: 'Connect SparkyFitness' }));
  await user.type(screen.getByLabelText('Its address'), 'sparky.test');
  await user.type(screen.getByLabelText('API key'), 'secret');

  mocked.connectSparky.mockRejectedValueOnce(new Error("SparkyFitness doesn't take this key"));
  await user.press(screen.getByRole('button', { name: 'Connect' }));
  expect(screen.getByRole('alert')).toHaveTextContent("SparkyFitness doesn't take this key");

  mocked.connectSparky.mockResolvedValueOnce({ weight: 70 });
  mocked.sparkyAddress.mockReturnValue('https://sparky.test');
  await user.press(screen.getByRole('button', { name: 'Connect' }));
  expect(mocked.connectSparky).toHaveBeenLastCalledWith('ann@example.com', 'sparky.test', 'secret');
  expect(screen.getByText('Found weight 70 kg.')).toBeTruthy();
  expect(screen.queryByLabelText('API key')).toBeNull();

  await user.press(screen.getByRole('button', { name: 'Disconnect SparkyFitness' }));
  expect(mocked.forgetSparky).toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Connect SparkyFitness' })).toBeTruthy();
});
