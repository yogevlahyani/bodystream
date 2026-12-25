/** The app's own login and pairing code against a running server. Needs BODYSTREAM_URL. */
import {
  addThisPhone,
  deleteMotion,
  getDays,
  getDevices,
  pairWatch,
  removeDevice,
} from '../src/api';
import { auth, getServer, setServer } from '../src/auth';

// What it returns in an installed app. In Jest there is no app to read the scheme from.
jest.mock('expo-linking', () => ({ createURL: () => 'bodystream://' }));

const describeWithServer = process.env.BODYSTREAM_URL ? describe : describe.skip;

describeWithServer('with a server', () => {
  const post = async (path: string, body: object, token?: string) => {
    const response = await fetch(getServer() + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(body),
      credentials: 'omit',
    });
    return response.json();
  };

  // As if typed on the sign-in screen.
  beforeAll(() => setServer(`${process.env.BODYSTREAM_URL}/`));

  test('sign up, pair a watch, see it, remove it, delete the account', async () => {
    const person = { email: `${Date.now()}@example.com`, password: 'correct horse battery' };
    const headers = { 'x-signup-code': process.env.SIGNUP_CODE ?? '' };
    const refused = await auth.signUp.email({ ...person, name: 'x' });
    expect(refused.error?.message).toBe('Wrong sign-up code');
    const { error } = await auth.signUp.email({ ...person, name: 'x' }, { headers });
    expect(error).toBeNull();
    expect(await getDays(1)).toEqual([]);

    await expect(pairWatch('AAAA-AAAA')).rejects.toThrow('not right');
    const client = { client_id: 'watch' };
    const code = await post('/api/auth/device/code', client);
    await pairWatch(`${code.user_code.slice(0, 4)}-${code.user_code.slice(4)}`.toLowerCase());
    const session = await post('/api/auth/device/token', {
      ...client,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: code.device_code,
    });
    const device = await post('/v1/devices', { name: 'Test watch' }, session.access_token);

    expect(await getDevices()).toMatchObject([{ id: device.id, name: 'Test watch' }]);
    await addThisPhone('Phone');
    await deleteMotion();
    // The phone itself isn't a watch.
    expect(await getDevices()).toHaveLength(1);
    await removeDevice(device.id);
    expect((await getDevices())[0]?.revokedAt).not.toBeNull();

    expect((await auth.deleteUser({ password: 'wrong' })).error).not.toBeNull();
    expect((await auth.deleteUser({ password: person.password })).error).toBeNull();
    await expect(getDevices()).rejects.toThrow('401');
  });

  test('nobody can ask for reset links without end', async () => {
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      const { error } = await auth.requestPasswordReset({ email: 'nobody@example.com' });
      statuses.push(error?.status);
    }
    expect(statuses.at(-1)).toBe(429);
  });
});
