import type { Ref } from 'react';
import { Linking, StyleSheet } from 'react-native';
import { WebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';
import { getServer } from './auth';

/** A page that the server draws. It talks with the app, and never gets the login. */
export function ServerPage<FromPage>({
  ref,
  path,
  query = '',
  missing,
  onSaid,
  onProblem,
  ...props
}: Omit<WebViewProps, 'source' | 'onMessage'> & {
  ref: Ref<WebView<object>>;
  /** Such as `/body/`. */
  path: string;
  query?: string;
  /** What to say when the server is too old to have it. */
  missing: string;
  onSaid: (said: FromPage) => unknown;
  onProblem: (problem: string) => void;
}) {
  const home = getServer() + path;
  const origin = originOf(home);
  const listen = ({ nativeEvent }: WebViewMessageEvent) => {
    // Android gives only the origin of the page here, and an old WebView its whole address.
    if (originOf(nativeEvent.url) === origin) onSaid(JSON.parse(nativeEvent.data) as FromPage);
  };
  return (
    <WebView<object>
      ref={ref}
      style={styles.page}
      source={{ uri: home + query }}
      originWhitelist={['*']}
      setSupportMultipleWindows={false}
      overScrollMode="never"
      onShouldStartLoadWithRequest={({ url }) => {
        if (url.startsWith(home)) return true;
        void Linking.openURL(url).catch(() => undefined);
        return false;
      }}
      onMessage={listen}
      onError={() => onProblem("Can't reach the server")}
      onHttpError={({ nativeEvent }) =>
        onProblem(
          nativeEvent.statusCode === 404
            ? missing
            : `The server answered ${nativeEvent.statusCode}`,
        )
      }
      {...props}
    />
  );
}

/** Written like a browser writes it. */
const originOf = (url: string) =>
  /^https?:\/\/[^/]+/i
    .exec(url)?.[0]
    .toLowerCase()
    .replace(/^(https:.*):443$|^(http:.*):80$/, '$1$2');

const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: 'transparent' } });
