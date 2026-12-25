import { useImperativeHandle } from 'react';
import { View } from 'react-native';

/** What the app said to the page. */
export const said = jest.fn();

export function WebView({ ref, ...props }: { ref: never }) {
  useImperativeHandle(ref, () => ({ postMessage: said }));
  return <View testID="page" {...props} />;
}
