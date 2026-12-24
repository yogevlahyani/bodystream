import type { ConfigContext, ExpoConfig } from 'expo/config';

/** app.json, with the version of a release when there is one. */
export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  version: process.env.APP_VERSION ?? config.version,
  android: { ...config.android, versionCode: Number(process.env.VERSION_CODE ?? 1) },
});
