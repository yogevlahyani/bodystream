import { PermissionsAndroid, Platform } from 'react-native';
import { type MotionState, phoneMotion } from '../modules/phone-motion';
import { addThisPhone, deleteMotion, removeDevice } from '../src/api';
import {
  checkMotion,
  eraseMotion,
  finishMotion,
  forgetMotion,
  motionState,
  setMotion,
} from '../src/motion';

jest.mock('../modules/phone-motion', () => ({
  phoneMotion: Object.fromEntries(
    ['state', 'start', 'resume', 'stop', 'stopAndSend', 'drop', 'forget'].map((name) => [
      name,
      jest.fn(),
    ]),
  ),
}));
jest.mock('../src/api', () => ({
  addThisPhone: jest.fn(),
  deleteMotion: jest.fn(),
  removeDevice: jest.fn(),
}));
jest.mock('../src/auth', () => ({ getServer: () => 'https://test' }));

const motion = jest.mocked(phoneMotion!);
const me = 'me@example.com';
const nothing: MotionState = {
  available: true,
  owner: null,
  device: null,
  on: false,
  since: null,
  keepsAwake: null,
  missingSeconds: 0,
  waitingBytes: 0,
  problem: null,
};
const mine = { ...nothing, owner: me, device: 'phone-1' };
const recording = { ...mine, on: true, since: 1 };

beforeEach(() => {
  jest.resetAllMocks();
  Platform.OS = 'android';
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('denied');
  motion.state.mockReturnValue(nothing);
  motion.start.mockImplementation(() => void motion.state.mockReturnValue(recording));
  motion.resume.mockImplementation(() => void motion.state.mockReturnValue(recording));
  jest.mocked(addThisPhone).mockResolvedValue({ id: 'phone-1', token: 'secret' });
  jest.mocked(removeDevice).mockResolvedValue();
});

test('gets its own place on the server the first time, and keeps it', async () => {
  await setMotion(me, true);
  expect(motion.start).toHaveBeenCalledWith(me, 'https://test', 'phone-1', 'secret');
  await setMotion(me, false);
  expect(motion.stop).toHaveBeenCalled();
  motion.state.mockReturnValue(mine);
  await setMotion(me, true);
  expect(motion.resume).toHaveBeenCalled();
  expect(addThisPhone).toHaveBeenCalledTimes(1);
});

test('records nothing if the server refuses', async () => {
  jest.mocked(addThisPhone).mockRejectedValueOnce(new Error('too old'));
  await expect(setMotion(me, true)).rejects.toThrow('too old');
  expect(motion.start).not.toHaveBeenCalled();
});

test('another account finds nothing of the one before', async () => {
  motion.state.mockReturnValue({ ...recording, owner: 'someone@example.com' });
  await checkMotion('someone@example.com');
  expect(motion.forget).not.toHaveBeenCalled();
  await checkMotion(me);
  expect(motion.forget).toHaveBeenCalled();
});

test('signing out ends the token and forgets everything, also without a network', async () => {
  expect(await finishMotion()).toBe(0);
  expect(motion.stopAndSend).not.toHaveBeenCalled();
  motion.state.mockReturnValue(recording);
  motion.stopAndSend.mockResolvedValue(7);
  expect(await finishMotion()).toBe(7);
  jest.mocked(removeDevice).mockRejectedValueOnce(new Error('No network'));
  await forgetMotion();
  expect(removeDevice).toHaveBeenCalledWith('phone-1');
  expect(motion.forget).toHaveBeenCalled();
});

test('deletes what waits here before what the server has', async () => {
  const order: string[] = [];
  motion.drop.mockImplementation(async () => void order.push('here'));
  jest.mocked(deleteMotion).mockImplementation(async () => void order.push('there'));
  await eraseMotion();
  expect(order).toEqual(['here', 'there']);
});

test('is not there on a phone without the sensor', () => {
  expect(motionState()).toEqual(nothing);
  motion.state.mockReturnValue({ ...nothing, available: false });
  expect(motionState()).toBeNull();
});
