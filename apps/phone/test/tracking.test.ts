import * as Location from 'expo-location';
import { phoneUse } from '../modules/phone-use';
import { type Activity, sendActivity } from '../src/api';
import {
  addPlace,
  endVisit,
  forgetTracking,
  getTracking,
  removePlace,
  sendTracking,
  setPhoneUse,
  visit,
} from '../src/tracking';

let mockFile: string | null = null;
jest.mock('expo-file-system', () => ({
  Paths: { document: '' },
  File: class {
    textSync() {
      if (mockFile === null) throw new Error('No file');
      return mockFile;
    }
    writeSync(text: string) {
      mockFile = text;
    }
    delete() {
      mockFile = null;
    }
  },
}));
jest.mock('expo-location', () => ({
  Accuracy: { High: 4 },
  requestForegroundPermissionsAsync: jest.fn(),
  requestBackgroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
  startGeofencingAsync: jest.fn(),
  hasStartedGeofencingAsync: jest.fn().mockResolvedValue(true),
  stopGeofencingAsync: jest.fn(),
}));
jest.mock('expo-task-manager', () => ({
  isTaskRegisteredAsync: jest.fn().mockResolvedValue(false),
}));
jest.mock('expo-background-task', () => ({ registerTaskAsync: jest.fn() }));
jest.mock('../modules/phone-use', () => ({
  phoneUse: { isAllowed: jest.fn(), events: jest.fn() },
}));
jest.mock('../src/api', () => ({ sendActivity: jest.fn() }));
jest.mock('../src/motion', () => ({ checkMotion: jest.fn() }));

const location = jest.mocked(Location);
const use = jest.mocked(phoneUse!);
const send = jest.mocked(sendActivity);
const me = 'me@example.com';
const sent = (): Activity[] => send.mock.calls.flatMap(([items]) => items);

beforeEach(() => {
  mockFile = null;
  send.mockReset().mockResolvedValue();
  use.isAllowed.mockReturnValue(true);
  use.events.mockReset().mockResolvedValue([]);
  location.requestForegroundPermissionsAsync.mockResolvedValue({ granted: true } as never);
  location.requestBackgroundPermissionsAsync.mockResolvedValue({ granted: true } as never);
  location.getLastKnownPositionAsync.mockResolvedValue(null);
  location.getCurrentPositionAsync.mockResolvedValue({
    coords: { latitude: 12.345678, longitude: 98.765432 },
  } as never);
});

test('does nothing until it is turned on', async () => {
  await sendTracking();
  expect(use.events).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(await getTracking(me)).toMatchObject({ phoneUse: false, places: [] });
});

test('sends phone use from the moment it is turned on, and only once', async () => {
  const before = Date.now();
  await setPhoneUse(me, true);
  use.events.mockResolvedValue([
    { t: before + 1_000, type: 'front', app: 'Maps' },
    { t: before + 5_000, type: 'off', app: null },
  ]);
  await sendTracking();
  expect(use.events.mock.calls[0]![0]).toBeGreaterThanOrEqual(before);
  expect(sent()).toMatchObject([{ kind: 'app', name: 'Maps' }]);

  use.events.mockResolvedValue([]);
  await sendTracking();
  expect(use.events.mock.calls[1]![0]).toBe(before + 5_001);
  expect(sent()).toHaveLength(1);
});

test('sends the names of places, never where they are', async () => {
  const { places } = await addPlace(me, 'Gym');
  visit(places[0]!); // Android says so again when it starts to watch.
  visit(null, Date.now() + 60_000);
  await sendTracking();
  expect(sent().map(({ kind, name, endsAt }) => [kind, name, endsAt !== null])).toEqual([
    ['place', 'Gym', false],
    ['place', 'Gym', true],
  ]);
  expect(JSON.stringify(send.mock.calls)).not.toMatch(/12\.34|98\.76/);
});

test('keeps visits until they are sent, also one that happens meanwhile', async () => {
  const { places } = await addPlace(me, 'Gym');
  send.mockRejectedValueOnce(new Error('No network'));
  await expect(sendTracking()).rejects.toThrow('No network');
  send.mockImplementationOnce(async () => visit(null, Date.now() + 1_000));
  await sendTracking();
  send.mockClear();
  await sendTracking();
  expect(sent()).toMatchObject([{ name: 'Gym', endsAt: expect.any(String) }]);
  await removePlace(places[0]!.id);
  expect(location.stopGeofencingAsync).toHaveBeenCalled();
});

test('notices by itself when Android missed the leaving, but not at the edge', async () => {
  await addPlace(me, 'Gym');
  const seen = (latitude: number, later: number) =>
    location.getLastKnownPositionAsync.mockResolvedValue({
      coords: { latitude, longitude: 98.765432 },
      timestamp: Date.now() + later,
    } as never);
  seen(12.3472, 30_000); // About 170 m away.
  await sendTracking();
  expect(sent()).toHaveLength(1);
  seen(12.36, 60_000);
  await sendTracking();
  expect(sent().at(-1)).toMatchObject({ name: 'Gym', endsAt: expect.any(String) });
  seen(12.3457, 90_000);
  await sendTracking();
  expect(sent().at(-1)).toMatchObject({ name: 'Gym', endsAt: null });
  // Nothing recent is known, so it asks for a new one. A rough one doesn't count.
  location.getLastKnownPositionAsync.mockResolvedValue(null);
  const now = (accuracy: number) =>
    location.getCurrentPositionAsync.mockResolvedValue({
      coords: { latitude: 12.36, longitude: 98.765432, accuracy },
      timestamp: Date.now() + 120_000,
    } as never);
  now(900);
  await sendTracking();
  expect(sent().at(-1)).toMatchObject({ name: 'Gym', endsAt: null });
  now(20);
  await sendTracking();
  expect(sent().at(-1)).toMatchObject({ name: 'Gym', endsAt: expect.any(String) });
  // From before it left, so it doesn't bring it back.
  seen(12.3457, 100_000);
  const before = sent().length;
  await sendTracking();
  expect(sent()).toHaveLength(before);
});

test('ends the visit on the server when someone signs out', async () => {
  await endVisit();
  expect(send).not.toHaveBeenCalled();
  await addPlace(me, 'Gym');
  await endVisit();
  expect(sent().at(-1)).toMatchObject({ name: 'Gym', endsAt: expect.any(String) });
});

test('refuses a place without the permission, and says what is missing', async () => {
  location.requestBackgroundPermissionsAsync.mockResolvedValue({ granted: false } as never);
  await expect(addPlace(me, 'Gym')).rejects.toThrow('Allow all the time');
  expect(mockFile).toBeNull();
});

test('signing out, or another account, drops everything on this phone', async () => {
  await addPlace(me, 'Gym');
  expect(await getTracking('someone@example.com')).toMatchObject({ places: [], waiting: [] });
  expect(mockFile).toBeNull();
  await addPlace(me, 'Gym');
  await sendTracking('someone@example.com');
  await setPhoneUse(me, true);
  await forgetTracking();
  await sendTracking();
  expect(send).not.toHaveBeenCalled();
});
