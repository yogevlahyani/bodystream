import * as SecureStore from 'expo-secure-store';
import { saveShape } from '../src/api';
import { connectSparky, forgetSparky, sparkyAddress, trained, withSparky } from '../src/sparky';

jest.mock('../src/api', () => ({ saveShape: jest.fn() }));

const owner = 'ann@example.com';
const shape = { gender: 'other', height: 171, weight: 68, bodyFat: null, age: 41, wrist: 'left' };
const ask = jest.fn();
const answer = (body: object | string, status = 200) =>
  ask.mockResolvedValue(
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  );

beforeEach(async () => {
  jest.resetAllMocks();
  globalThis.fetch = ask;
  await forgetSparky();
});

test('takes the newest measures, and saves them once', async () => {
  answer({ weight: 70.0412, height: null, body_fat_percentage: null, waist: 80 });
  expect(await connectSparky(owner, ' sparky.test/ ', ' secret ')).toEqual({ weight: 70 });
  const [url, init] = ask.mock.calls[0]!;
  expect(url).toMatch(
    /^https:\/\/sparky\.test\/api\/measurements\/check-in\/latest-on-or-before-date\?date=\d{4}-\d\d-\d\d$/,
  );
  expect(init.headers).toEqual({ Authorization: 'Bearer secret' });

  answer({ weight: 70.0412, height: null, body_fat_percentage: null });
  const next = await withSparky(owner, shape);
  expect(next).toEqual({ ...shape, weight: 70 });
  expect(saveShape).toHaveBeenCalledWith(next);
  answer({ weight: 70.0412 });
  expect(await withSparky(owner, next)).toBe(next);
  expect(saveShape).toHaveBeenCalledTimes(1);
});

test('counts the sets of the last seven days', async () => {
  expect(await trained(owner)).toBeNull();
  answer({});
  await connectSparky(owner, 'sparky.test', 'secret');
  answer({ muscleGroupSets: { Chest: 6, 'Lower Back': 3, Calves: 0 }, exerciseEntries: [] });
  expect(await trained(owner)).toEqual({ chest: 6, 'lower back': 3 });
  const url = new URL(ask.mock.lastCall![0]);
  expect(url.pathname).toBe('/api/reports/exercise-dashboard');
  const [from, to] = ['startDate', 'endDate'].map((name) => url.searchParams.get(name)!);
  expect(Date.parse(to!) - Date.parse(from!)).toBe(6 * 86_400_000);
  answer({});
  expect(await trained(owner)).toEqual({});
});

test('leaves out what no body has', async () => {
  answer({ weight: 700, height: 17, body_fat_percentage: 21.26 });
  expect(await connectSparky(owner, 'sparky.test', 'secret')).toEqual({ bodyFat: 21.3 });
});

test.each([
  [401, '{}', "SparkyFitness doesn't take this key"],
  [500, '{}', 'SparkyFitness answered 500'],
  [200, '<!doctype html>', 'This address is not a SparkyFitness'],
])('keeps nothing after a %s', async (status, body, words) => {
  answer(body, status);
  await expect(connectSparky(owner, 'sparky.test', 'secret')).rejects.toThrow(words);
  expect(sparkyAddress(owner)).toBeNull();
});

test("says so when it can't be reached", async () => {
  ask.mockRejectedValue(new TypeError('Network request failed'));
  await expect(connectSparky(owner, 'sparky.test', 'secret')).rejects.toThrow(
    "Can't reach SparkyFitness",
  );
});

test("is not used for someone else's body, and can be forgotten", async () => {
  answer({ weight: 70 });
  await connectSparky(owner, 'sparky.test', 'secret');
  ask.mockClear();
  expect(await withSparky('ben@example.com', shape)).toBe(shape);
  expect(await withSparky(owner, null)).toBeNull();
  await forgetSparky();
  expect(await withSparky(owner, shape)).toBe(shape);
  expect(ask).not.toHaveBeenCalled();
  expect(SecureStore.getItem('bodystream_sparky')).toBeNull();
});
