import { auth, getServer } from './auth';

export interface Device {
  id: string;
  name: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
}

export interface Day {
  day: string;
  bytes: number;
  /** Samples per stream. */
  streams: Record<string, number>;
}

async function call(path: string, method = 'GET') {
  const response = await fetch(getServer() + path, {
    method,
    headers: { Cookie: await auth.getCookie() },
    // The cookie is set by hand above. React Native's own cookie jar would get in the way.
    credentials: 'omit',
  });
  if (!response.ok) throw new Error(`The server answered ${response.status}`);
  return response;
}

export const getDevices = async (): Promise<Device[]> => (await call('/v1/devices')).json();

export async function getDays(): Promise<Day[]> {
  const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
  return (await call(`/v1/days?tz=${tz}`)).json();
}

export const removeDevice = async (id: string): Promise<void> => {
  await call(`/v1/devices/${id}`, 'DELETE');
};

/** Lets the watch that shows this code into the account. */
export async function pairWatch(code: string): Promise<void> {
  // Looking the code up first ties it to this account. Only then can it be approved.
  const found = await auth.device({ query: { user_code: code } });
  if (found.error) throw new Error('That code is not right, or it ran out');
  const approved = await auth.device.approve({ userCode: code });
  if (approved.error) throw new Error('That code is not right, or it ran out');
}
