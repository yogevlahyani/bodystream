import { expoClient } from '@better-auth/expo/client';
import { deviceAuthorizationClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';
import * as SecureStore from 'expo-secure-store';

const KEY = 'bodystream_server';
const PLACEHOLDER = 'https://server.invalid';

let server = SecureStore.getItem(KEY) ?? process.env.EXPO_PUBLIC_API_URL ?? '';

/** Address of the server this phone uses, or '' before the first sign-in. */
export const getServer = () => server;

/** Turns what someone types into an address. Without http or https it becomes https. */
export function toAddress(typed: string): string {
  const text = typed.trim().replace(/\/+$/, '');
  return text === '' || /^https?:\/\//i.test(text) ? text : `https://${text}`;
}

export function setServer(typed: string) {
  const address = toAddress(typed);
  if (address === server) return;
  server = address;
  SecureStore.setItem(KEY, address);
  // The login for the old server is not for the new one to see.
  SecureStore.setItem('bodystream_cookie', '{}');
  SecureStore.setItem('bodystream_session_data', '{}');
}

export const auth = createAuthClient({
  // The client wants its address when the app starts. The real one can still change after that.
  baseURL: PLACEHOLDER,
  fetchOptions: {
    customFetchImpl: async (url, init) => {
      if (!server) throw new Error('No server yet');
      return fetch(url.toString().replace(PLACEHOLDER, server), init);
    },
  },
  plugins: [
    expoClient({ scheme: 'bodystream', storagePrefix: 'bodystream', storage: SecureStore }),
    deviceAuthorizationClient(),
  ],
});
