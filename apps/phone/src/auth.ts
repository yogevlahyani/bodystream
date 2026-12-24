import { expoClient } from '@better-auth/expo/client';
import { deviceAuthorizationClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';
import * as SecureStore from 'expo-secure-store';

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:3000';

export const auth = createAuthClient({
  baseURL: API_URL,
  plugins: [
    expoClient({ scheme: 'bodystream', storagePrefix: 'bodystream', storage: SecureStore }),
    deviceAuthorizationClient(),
  ],
});
