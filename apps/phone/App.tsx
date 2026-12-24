import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Home } from './src/Home';
import { SignIn } from './src/SignIn';
import { auth } from './src/auth';
import { Screen } from './src/ui';

export default function App() {
  const { data, isPending } = auth.useSession();
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {data ? (
        <Home key={data.user.id} email={data.user.email} />
      ) : isPending ? (
        <Screen>
          <ActivityIndicator />
        </Screen>
      ) : (
        <SignIn />
      )}
    </SafeAreaProvider>
  );
}
